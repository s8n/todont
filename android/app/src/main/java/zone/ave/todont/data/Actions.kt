package zone.ave.todont.data

import zone.ave.todont.logic.DuplicateTarget
import zone.ave.todont.logic.duplicateOps
import zone.ave.todont.logic.orderAfter
import zone.ave.todont.logic.orderBetween
import zone.ave.todont.logic.todayIn
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

fun recurrenceJson(r: Recurrence?): JsonElement =
    r?.let { JCompact.encodeToJsonElement(Recurrence.serializer(), it) } ?: JsonNull

fun labelsJson(labels: List<String>): JsonElement = JsonArray(labels.map { JsonPrimitive(it) })

/**
 * The edits the app can make, each turned into ops and handed to the
 * repository. Screens, the widget and notification buttons all come through
 * here, so an action behaves the same wherever it is started.
 */
class Actions(private val repo: Repository, private val clock: () -> Long = System::currentTimeMillis) {
    private val s: Snapshot get() = repo.snapshot

    private fun put(table: String, id: String, build: JsonObjectBuilder.() -> Unit) = Op("put", table, id, buildJsonObject(build))

    /** Of the given tasks, the ones none of whose ancestors is also given: acting on a parent covers its subtasks. */
    private fun roots(ids: Collection<String>): List<Task> {
        val set = ids.toSet()
        return ids.mapNotNull { s.task(it) }.filter { t ->
            var p = t.parentId?.let { s.t.tasks[it] }
            var covered = false
            var guard = 0
            while (p != null && guard++ < 100) {
                if (p.id in set) { covered = true; break }
                p = p.parentId?.let { s.t.tasks[it] }
            }
            !covered
        }
    }

    // ---- tasks ----------------------------------------------------------------

    suspend fun addTask(
        title: String,
        projectId: String,
        sectionId: String? = null,
        parentId: String? = null,
        extra: JsonObject = JsonObject(emptyMap()),
        reminders: List<Pair<String?, Int?>> = emptyList(),
    ): String {
        val id = newId()
        val siblings = if (parentId != null) s.children[parentId].orEmpty() else s.topLevel(projectId, sectionId)
        val ops = ArrayList<Op>()
        ops.add(
            Op(
                "put", "tasks", id,
                JsonObject(
                    buildJsonObject {
                        put("projectId", projectId); put("sectionId", sectionId); put("parentId", parentId)
                        put("title", title); put("sortOrder", orderAfter(siblings.map { it.sortOrder }))
                        put("createdAt", clock())
                    } + extra,
                ),
            ),
        )
        for ((at, minutesBefore) in reminders) {
            ops.add(
                put("reminders", newId()) {
                    put("taskId", id)
                    if (at != null) { put("kind", "at"); put("at", at) } else { put("kind", "before"); put("minutesBefore", minutesBefore ?: 0) }
                },
            )
        }
        ops.addAll(newLabels((extra["labels"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.content }))
        repo.submit(ops)
        return id
    }

    /** A label used for the first time gets a row of its own, so it can be given a color, renamed or deleted. */
    private fun newLabels(names: List<String>): List<Op> {
        var order = orderAfter(s.labels.map { it.sortOrder })
        val known = s.labels.map { it.name }.toSet()
        return names.distinct().filter { it !in known }.map { name -> put("labels", newId()) { put("name", name); put("sortOrder", order++) } }
    }

    suspend fun setLabels(id: String, names: List<String>): Submitted =
        repo.submit(listOf(put("tasks", id) { put("labels", labelsJson(names)) }) + newLabels(names))

    suspend fun update(id: String, build: JsonObjectBuilder.() -> Unit): Submitted = repo.submit(listOf(put("tasks", id, build)))

    /** Move a task to where `orders` (see placeOrders) puts it; `build` says what else about it changes. */
    suspend fun place(id: String, orders: Map<String, Double>, build: JsonObjectBuilder.() -> Unit = {}): Submitted =
        repo.submit(orders.map { (row, order) -> put("tasks", row) { if (row == id) build(); put("sortOrder", order) } })

    suspend fun updateAll(ids: Collection<String>, build: JsonObjectBuilder.() -> Unit): Submitted =
        repo.submit(ids.filter { s.task(it) != null }.map { put("tasks", it, build) })

    suspend fun complete(ids: Collection<String>): Submitted {
        val now = clock()
        val today = todayIn(null, now)
        return repo.submit(roots(ids).filter { it.completedAt == null }.map { Op.complete(it.id, now, today, it.dueDate) })
    }

    suspend fun uncomplete(id: String): Submitted = update(id) { put("completedAt", JsonNull) }

    suspend fun delete(ids: Collection<String>): Submitted = repo.submit(roots(ids).map { Op("del", "tasks", it.id) })

    suspend fun restore(id: String): Submitted = repo.submit(listOf(Op("restore", "tasks", id)))

    suspend fun undo(done: Submitted) {
        repo.submit(done.undo)
    }

    /**
     * Deep-copy tasks. With no project given the copy lands right below its
     * original; otherwise at the end of the chosen project or section.
     * `subtasksOnly` leaves each task itself out and copies its subtasks as
     * top-level tasks, which is how a recipe's ingredients reach a shopping list.
     */
    suspend fun duplicate(ids: Collection<String>, projectId: String? = null, sectionId: String? = null, subtasksOnly: Boolean = false): Submitted {
        val snap = s
        val now = clock()
        val ops = ArrayList<Op>()
        var next = if (projectId != null) orderAfter(snap.topLevel(projectId, sectionId).map { it.sortOrder }) else 0.0
        for (root in roots(ids)) {
            val target = if (projectId != null) {
                DuplicateTarget(projectId, sectionId, null, next)
            } else if (subtasksOnly) {
                // In place, "subtasks only" means next to the parent, at the end of its list.
                val siblings = if (root.parentId != null) snap.children[root.parentId].orEmpty() else snap.topLevel(root.projectId, root.sectionId)
                DuplicateTarget(root.projectId, root.sectionId, root.parentId, maxOf(next, orderAfter(siblings.map { it.sortOrder })))
            } else {
                val siblings = if (root.parentId != null) snap.children[root.parentId].orEmpty() else snap.topLevel(root.projectId, root.sectionId)
                val after = siblings.firstOrNull { it.sortOrder > root.sortOrder }?.sortOrder
                DuplicateTarget(root.projectId, root.sectionId, root.parentId, orderBetween(root.sortOrder, after))
            }
            val made = duplicateOps(root, snap.children, target, now, subtasksOnly)
            ops.addAll(made)
            if (projectId != null || subtasksOnly) next = target.sortOrder + (if (subtasksOnly) snap.children[root.id].orEmpty().size else 1)
        }
        return repo.submit(ops)
    }

    suspend fun move(ids: Collection<String>, projectId: String, sectionId: String?): Submitted {
        var next = orderAfter(s.topLevel(projectId, sectionId).map { it.sortOrder })
        return repo.submit(
            roots(ids).map { t ->
                put("tasks", t.id) {
                    if (t.projectId != projectId) put("projectId", projectId)
                    put("sectionId", sectionId); put("parentId", JsonNull); put("sortOrder", next++)
                }
            },
        )
    }

    suspend fun setDue(ids: Collection<String>, date: String?, time: String?, recurrence: Recurrence?, keepTime: Boolean = false, keepRecurrence: Boolean = false): Submitted =
        updateAll(ids) {
            put("dueDate", date)
            if (!keepTime) put("dueTime", time)
            if (!keepRecurrence) put("recurrence", recurrenceJson(recurrence))
        }

    // ---- structure --------------------------------------------------------------

    suspend fun addProject(name: String, color: String, view: String = "list"): String {
        val id = newId()
        repo.submit(listOf(put("projects", id) { put("name", name); put("color", color); put("view", view) }))
        return id
    }

    /** Copy a project: its sections and every open task with its subtasks. Returns the copy's id. */
    suspend fun duplicateProject(id: String): String? {
        val snap = s
        val p = snap.project(id) ?: return null
        val copy = newId()
        val now = clock()
        val ops = ArrayList<Op>()
        ops.add(put("projects", copy) { put("name", "${p.name} copy"); put("color", p.color); put("view", p.view); put("description", p.description) })
        val sectionMap = LinkedHashMap<String?, String?>()
        sectionMap[null] = null
        for (sec in snap.sections(id)) {
            val sid = newId()
            sectionMap[sec.id] = sid
            ops.add(put("sections", sid) { put("projectId", copy); put("name", sec.name); put("sortOrder", sec.sortOrder); put("hideChecks", sec.hideChecks) })
        }
        for ((from, to) in sectionMap) {
            for (t in snap.topLevel(id, from)) {
                if (t.completedAt != null) continue
                ops.addAll(duplicateOps(t, snap.children, DuplicateTarget(copy, to, null, t.sortOrder), now, false))
            }
        }
        repo.submit(ops)
        return copy
    }

    suspend fun updateProject(id: String, build: JsonObjectBuilder.() -> Unit) = repo.submit(listOf(put("projects", id, build)))
    suspend fun deleteProject(id: String) = repo.submit(listOf(Op("del", "projects", id)))
    suspend fun leaveProject(id: String) = repo.submit(listOf(Op("del", "members", memberId(id, s.userId))))

    /** This user's own view of a project: favorite, position in the sidebar, the two notification switches. */
    suspend fun updateMembership(projectId: String, build: JsonObjectBuilder.() -> Unit) =
        repo.submit(listOf(put("members", memberId(projectId, s.userId), build)))

    /** Projects' new places in this user's menu. */
    suspend fun reorderProjects(orders: Map<String, Double>) =
        repo.submit(orders.map { (id, order) -> put("members", memberId(id, s.userId)) { put("sortOrder", order) } })

    /** New places for labels or filters. */
    suspend fun reorderOwned(table: String, orders: Map<String, Double>) =
        repo.submit(orders.map { (id, order) -> put(table, id) { put("sortOrder", order) } })

    /** `sortOrder` places the section between two others; without it the section goes last. */
    suspend fun addSection(projectId: String, name: String, sortOrder: Double? = null): String {
        val id = newId()
        repo.submit(listOf(put("sections", id) {
            put("projectId", projectId); put("name", name); put("sortOrder", sortOrder ?: orderAfter(s.sections(projectId).map { it.sortOrder }))
        }))
        return id
    }

    suspend fun updateSection(id: String, build: JsonObjectBuilder.() -> Unit) = repo.submit(listOf(put("sections", id, build)))
    /** Several sections' new sortOrders in one edit, so a move is undone as one. */
    suspend fun reorderSections(orders: Map<String, Double>): Submitted {
        val old = orders.keys.mapNotNull { id -> s.t.sections[id]?.let { id to it.sortOrder } }
        val done = repo.submit(orders.map { (id, order) -> put("sections", id) { put("sortOrder", order) } })
        if (done.errors.isNotEmpty()) return done
        // The repository works out undo for tasks only; putting the old orders back undoes a move.
        return Submitted(done.undo + old.map { (id, order) -> put("sections", id) { put("sortOrder", order) } }, done.errors)
    }
    suspend fun deleteSection(id: String) = repo.submit(listOf(Op("del", "sections", id)))

    suspend fun saveLabel(id: String?, name: String, color: String) =
        repo.submit(listOf(put("labels", id ?: newId()) {
            put("name", name); put("color", color)
            if (id == null) put("sortOrder", orderAfter(s.labels.map { it.sortOrder }))
        }))

    suspend fun deleteLabel(id: String) = repo.submit(listOf(Op("del", "labels", id)))

    suspend fun saveFilter(id: String?, name: String, query: String, color: String) =
        repo.submit(listOf(put("filters", id ?: newId()) {
            put("name", name); put("query", query); put("color", color)
            if (id == null) put("sortOrder", orderAfter(s.filters.map { it.sortOrder }))
        }))

    suspend fun deleteFilter(id: String) = repo.submit(listOf(Op("del", "filters", id)))

    // ---- comments and reminders -------------------------------------------------

    suspend fun addComment(taskId: String, content: String, attachment: Attachment? = null) =
        repo.submit(listOf(put("comments", newId()) {
            put("taskId", taskId); put("content", content); put("createdAt", clock())
            if (attachment != null) put("attachment", J.encodeToJsonElement(Attachment.serializer(), attachment))
        }))

    suspend fun addProjectComment(projectId: String, content: String, attachment: Attachment? = null) =
        repo.submit(listOf(put("comments", newId()) {
            put("projectId", projectId); put("content", content); put("createdAt", clock())
            if (attachment != null) put("attachment", J.encodeToJsonElement(Attachment.serializer(), attachment))
        }))

    suspend fun deleteComment(id: String) = repo.submit(listOf(Op("del", "comments", id)))

    suspend fun editComment(id: String, content: String) = repo.submit(listOf(put("comments", id) { put("content", content) }))

    suspend fun addReminder(taskId: String, at: String?, minutesBefore: Int?) =
        repo.submit(listOf(put("reminders", newId()) {
            put("taskId", taskId)
            if (at != null) { put("kind", "at"); put("at", at) } else { put("kind", "before"); put("minutesBefore", minutesBefore ?: 0) }
        }))

    suspend fun deleteReminder(id: String) = repo.submit(listOf(Op("del", "reminders", id)))

    suspend fun setSetting(key: String, value: JsonElement) =
        repo.submit(listOf(put("settings", s.userId) { put("data", JsonObject(mapOf(key to value))) }))

    /**
     * Switch one account-level notification kind on or off. The server merges
     * `notify` key by key, so only the kind that changed is sent; a kind that
     * is not listed counts as on.
     */
    suspend fun setNotify(event: String, on: Boolean) =
        setSetting("notify", JsonObject(mapOf(event to JsonPrimitive(on))))
}
