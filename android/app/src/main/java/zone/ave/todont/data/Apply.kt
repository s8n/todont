// Applies an op to the local tables the way the server will apply it
// (server/src/sync/engine.ts), so the screen shows the outcome before the
// server has answered. Handler by handler this follows the engine; where the
// engine issues an SQL cascade, the same rows are changed here directly.
//
// Like the engine, every handler checks before it changes anything: an op that
// throws OpError leaves the tables untouched.

package zone.ave.todont.data

import zone.ave.todont.logic.anchorRule
import zone.ave.todont.logic.collapseSpaces
import zone.ave.todont.logic.jsTrim
import zone.ave.todont.logic.nextOccurrence
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.contentOrNull
import kotlin.math.floor

class OpError(message: String) : Exception(message)

/** Columns a client may set, per table (model.ts TABLES minus serverOnly). */
private val WRITABLE: Map<String, Set<String>> = mapOf(
    "projects" to setOf("name", "color", "description", "view", "showCompleted", "archivedAt", "createdAt"),
    "members" to setOf("sortOrder", "favorite", "notifyAdded", "notifyCompleted", "mcpAccess"),
    "sections" to setOf("projectId", "name", "sortOrder", "collapsed", "showCompleted", "hideChecks", "createdAt"),
    "tasks" to setOf(
        "projectId", "sectionId", "parentId", "title", "description", "priority", "labels", "dueDate", "dueTime",
        "recurrence", "deadline", "durationMin", "assigneeId", "sortOrder", "collapsed", "completedAt", "completedBy", "createdAt",
    ),
    "labels" to setOf("name", "color", "sortOrder", "favorite"),
    "filters" to setOf("name", "query", "color", "sortOrder", "favorite"),
    "comments" to setOf("projectId", "taskId", "content", "attachment", "createdAt"),
    "reminders" to setOf("taskId", "kind", "at", "minutesBefore"),
    "users" to setOf("name"),
    "settings" to setOf("data"),
)

private val DATE_RE = Regex("^\\d{4}-\\d{2}-\\d{2}\\z")
private val TIME_RE = Regex("^([01]\\d|2[0-3]):[0-5]\\d\\z")
private val AT_RE = Regex("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}\\z")

private fun sanitize(table: String, fields: JsonObject?): Map<String, JsonElement> {
    val allowed = WRITABLE[table] ?: emptySet()
    return (fields ?: emptyMap()).filterKeys { it in allowed }
}

private fun <T> merged(ser: KSerializer<T>, old: T, fields: Map<String, JsonElement>): T =
    try {
        J.decodeFromJsonElement(ser, JsonObject(J.encodeToJsonElement(ser, old).jsonObject + fields))
    } catch (e: SerializationException) {
        throw OpError("A field has the wrong type")
    } catch (e: IllegalArgumentException) {
        throw OpError("A field has the wrong type")
    }

private fun str(v: JsonElement?): String? = (v as? JsonPrimitive)?.takeIf { it !is JsonNull && it.isString }?.content

private class Tx(val t: Tables, val userId: String, val now: Long) {
    fun <R : Row> live(map: Map<String, R>, id: String?): R? = if (id.isNullOrEmpty()) null else map[id]?.takeIf { it.isLive }

    fun isMember(projectId: String?, user: String = userId): Boolean =
        !projectId.isNullOrEmpty() && live(t.members, memberId(projectId, user)) != null

    fun needProject(projectId: String?): String {
        if (projectId.isNullOrEmpty() || !isMember(projectId) || live(t.projects, projectId) == null) throw OpError("No such project")
        return projectId
    }

    /** Subtasks of a task at any depth, as they stand now. */
    fun descendants(rootId: String, includeDeleted: Boolean = false): List<Task> {
        val byParent = HashMap<String, MutableList<Task>>()
        for (r in t.tasks.values) {
            if (r.parentId.isNullOrEmpty() || (!includeDeleted && !r.isLive)) continue
            byParent.getOrPut(r.parentId) { ArrayList() }.add(r)
        }
        val out = ArrayList<Task>()
        val seen = hashSetOf(rootId)
        fun walk(id: String) {
            for (c in byParent[id] ?: return) {
                if (!seen.add(c.id)) continue
                out.add(c)
                walk(c.id)
            }
        }
        walk(rootId)
        return out
    }

    fun put(row: Task) { t.tasks[row.id] = row.copy(updatedAt = now) }
}

/**
 * Subtasks go one level deep. A task put under a subtask (added offline, say,
 * before its parent became one) goes under that subtask's top-level task instead,
 * as on the server.
 */
private fun topLevelParent(tx: Tx, parentId: String?): String? {
    var p = parentId?.let { tx.live(tx.t.tasks, it) } ?: return parentId
    var i = 0
    while (!p.parentId.isNullOrEmpty() && i < 100) {
        p = tx.live(tx.t.tasks, p.parentId) ?: break
        i++
    }
    return p.id
}

private fun normalizeTask(tx: Tx, input: Task): Task {
    var t = input
    if (t.title.jsTrim().isEmpty()) throw OpError("A task needs a title")
    if (t.title.length > 4000) throw OpError("Title is too long")
    if (t.description.length > 20_000) throw OpError("Description is too long")
    if (!t.parentId.isNullOrEmpty()) {
        val parent = tx.live(tx.t.tasks, t.parentId)
        t = if (parent == null || parent.projectId != t.projectId || parent.id == t.id) t.copy(parentId = null)
        else t.copy(sectionId = parent.sectionId)
    } else if (t.parentId != null) t = t.copy(parentId = null)
    if (!t.sectionId.isNullOrEmpty()) {
        val s = tx.live(tx.t.sections, t.sectionId)
        if (s == null || s.projectId != t.projectId) t = t.copy(sectionId = null)
    } else if (t.sectionId != null) t = t.copy(sectionId = null)
    if (!t.assigneeId.isNullOrEmpty() && !tx.isMember(t.projectId, t.assigneeId)) t = t.copy(assigneeId = null)
    if (t.priority !in 1..4) t = t.copy(priority = 4)
    val labels = t.labels.map { it.jsTrim() }.filter { it.isNotEmpty() }.distinct()
    if (labels != t.labels) t = t.copy(labels = labels)
    if (t.dueDate != null && !DATE_RE.matches(t.dueDate!!)) throw OpError("dueDate must be YYYY-MM-DD")
    if (t.deadline != null && !DATE_RE.matches(t.deadline!!)) throw OpError("deadline must be YYYY-MM-DD")
    if (t.dueTime != null && !TIME_RE.matches(t.dueTime!!)) throw OpError("dueTime must be HH:MM")
    if (t.dueDate == null) t = t.copy(dueTime = null, recurrence = null)
    t.recurrence?.let { if (it.freq !in setOf("day", "week", "month", "year")) throw OpError("recurrence is malformed") }
    if (t.durationMin != null && t.durationMin!! <= 0) t = t.copy(durationMin = null)
    return t
}

private fun putTask(tx: Tx, id: String, raw: JsonObject?) {
    val f = sanitize("tasks", raw)
    val old = tx.t.tasks[id]
    if (old != null && !old.isLive) throw OpError("The task was deleted")

    if (old == null) {
        val projectId = tx.needProject(str(f["projectId"]))
        var t = merged(Task.serializer(), Task(id = id, projectId = projectId, createdAt = tx.now), f)
            .copy(id = id, deletedAt = null, createdBy = tx.userId)
        if (t.completedAt != null) t = t.copy(completedBy = tx.userId)
        // A subtask added (perhaps offline) under a parent that has since moved goes where the parent is now.
        val parent = tx.live(tx.t.tasks, t.parentId)
        if (parent != null && parent.projectId != t.projectId && tx.isMember(parent.projectId) && tx.live(tx.t.projects, parent.projectId) != null) {
            t = t.copy(projectId = parent.projectId)
        }
        if (!t.parentId.isNullOrEmpty()) t = t.copy(parentId = topLevelParent(tx, t.parentId))
        tx.put(normalizeTask(tx, t))
        return
    }

    tx.needProject(old.projectId)
    var t = merged(Task.serializer(), old, f)
    val moved = t.projectId != old.projectId
    if (moved) {
        tx.needProject(t.projectId)
        if ("sectionId" !in f) t = t.copy(sectionId = null)
        if ("parentId" !in f) t = t.copy(parentId = null)
    }
    if (!t.parentId.isNullOrEmpty() && t.parentId != old.parentId) {
        // Walk up from the new parent; meeting ourselves means a loop.
        var p = tx.t.tasks[t.parentId]
        var i = 0
        while (p != null && i < 100) {
            if (p.id == id) throw OpError("A task cannot be moved under its own subtask")
            p = p.parentId?.let { tx.t.tasks[it] }
            i++
        }
        // Subtasks go one level deep. A task already deeper (from before this rule) may stay where it is.
        if (!tx.live(tx.t.tasks, t.parentId)?.parentId.isNullOrEmpty()) throw OpError("A subtask cannot have subtasks")
        if (tx.descendants(id).isNotEmpty()) throw OpError("A task with subtasks cannot become a subtask")
    }
    if ("completedAt" in f) t = t.copy(completedBy = if (t.completedAt != null) tx.userId else null)
    t = normalizeTask(tx, t)
    tx.put(t)

    // Subtasks live where their parent lives, and are done when it is.
    val completedNow = old.completedAt == null && t.completedAt != null
    for (d in tx.descendants(id)) {
        var upd = d.copy(projectId = t.projectId, sectionId = t.sectionId)
        if (moved && !upd.assigneeId.isNullOrEmpty() && !tx.isMember(t.projectId, upd.assigneeId)) upd = upd.copy(assigneeId = null)
        if (completedNow && d.completedAt == null) upd = upd.copy(completedAt = t.completedAt, completedBy = tx.userId)
        if (upd != d) tx.put(upd)
    }
    // Comments go with the task (and its subtasks) to its new project, as on the server.
    if (moved) {
        val ids = (listOf(id) + tx.descendants(id).map { it.id }).toSet()
        for (c in tx.t.comments.values.toList()) {
            if (c.taskId in ids && c.projectId != t.projectId) tx.t.comments[c.id] = c.copy(projectId = t.projectId, updatedAt = tx.now)
        }
    }
}

private fun needTask(tx: Tx, id: String?): Task {
    val t = tx.live(tx.t.tasks, id)
    if (t == null || !tx.isMember(t.projectId)) throw OpError("No such task")
    return t
}

private fun delTask(tx: Tx, id: String) {
    val t = tx.t.tasks[id] ?: return
    if (!t.isLive) return // already gone: nothing to do
    if (!tx.isMember(t.projectId)) throw OpError("No such task")
    for (r in listOf(t) + tx.descendants(id)) tx.put(r.copy(deletedAt = tx.now))
}

private fun restoreTask(tx: Tx, id: String) {
    // A task deleted before this phone last fetched everything is only on the server, which brings it back with the next sync.
    val t = tx.t.tasks[id] ?: return
    if (!tx.isMember(t.projectId) || tx.live(tx.t.projects, t.projectId) == null) throw OpError("No such task")
    if (t.isLive) return
    val stamp = t.deletedAt
    var root = t.copy(deletedAt = null)
    // Its parent may have become a subtask since; subtasks go one level deep.
    if (!root.parentId.isNullOrEmpty()) root = root.copy(parentId = topLevelParent(tx, root.parentId))
    val parent = root.parentId?.let { tx.live(tx.t.tasks, it) }
    if (!root.parentId.isNullOrEmpty() && parent == null) root = root.copy(parentId = null)
    // The parent may have moved since: the subtask goes back under it, wherever it is now.
    if (parent != null) root = root.copy(projectId = parent.projectId, sectionId = parent.sectionId)
    if (!root.sectionId.isNullOrEmpty() && tx.live(tx.t.sections, root.sectionId) == null) root = root.copy(sectionId = null)
    tx.put(root)
    // Bring back what was deleted along with it, not subtasks deleted earlier.
    for (d in tx.descendants(id, includeDeleted = true)) {
        if (d.deletedAt == stamp) tx.put(d.copy(deletedAt = null, projectId = root.projectId, sectionId = root.sectionId))
    }
}

private fun completeTask(tx: Tx, id: String, at: Long?, today: String?, checkDue: Boolean, due: String?) {
    val t = needTask(tx, id)
    if (t.completedAt != null) return
    // Completed against another date than the task has now: that occurrence is
    // already done (or the task was rescheduled), so this changes nothing.
    if (checkDue && t.dueDate != due) return
    if (today == null || !DATE_RE.matches(today)) throw OpError("today must be YYYY-MM-DD")
    val rule = t.recurrence?.let { anchorRule(it, t.dueDate) }
    val next = rule?.let { nextOccurrence(it, t.dueDate, today) }
    if (next != null) {
        // A recurring task stays open and moves on, its rule pinned to the day it started on; its subtasks are reset.
        tx.put(t.copy(dueDate = next, recurrence = rule))
        for (d in tx.descendants(id)) {
            if (d.completedAt != null) tx.put(d.copy(completedAt = null, completedBy = null))
        }
    } else {
        val whenAt = if (at != null && at > 0) at else tx.now
        tx.put(t.copy(completedAt = whenAt, completedBy = tx.userId))
        for (d in tx.descendants(id)) {
            if (d.completedAt == null) tx.put(d.copy(completedAt = whenAt, completedBy = tx.userId))
        }
    }
}

private fun putProject(tx: Tx, id: String, raw: JsonObject?) {
    val f = sanitize("projects", raw).toMutableMap()
    val old = tx.t.projects[id]
    if (old != null && !old.isLive) throw OpError("The project was deleted")
    str(f["view"])?.let { if (it !in setOf("list", "board", "calendar")) throw OpError("Unknown view") }
    if (old == null) {
        val name = (str(f["name"]) ?: throw OpError("Project name is missing")).jsTrim()
        if (name.length > 500) throw OpError("Project name is too long")
        if (name.isEmpty()) throw OpError("A project needs a name")
        val p = merged(Project.serializer(), Project(id = id, createdAt = tx.now), f)
            .copy(id = id, deletedAt = null, name = name, isInbox = false, ownerId = tx.userId, updatedAt = tx.now)
        var order = 0.0
        for (m in tx.t.members.values) if (m.isLive && m.userId == tx.userId && m.sortOrder > order) order = m.sortOrder
        tx.t.projects[id] = p
        val mid = memberId(id, tx.userId)
        tx.t.members[mid] = Member(
            id = mid, projectId = id, userId = tx.userId, role = "owner", sortOrder = floor(order) + 1,
            favorite = false, notifyAdded = false, notifyCompleted = false, joinedAt = tx.now, updatedAt = tx.now,
        )
        return
    }
    tx.needProject(id)
    if (old.isInbox) {
        f.remove("name")
        f.remove("archivedAt")
    }
    if ("name" in f && (str(f["name"]) ?: throw OpError("Project name is missing")).jsTrim().isEmpty()) throw OpError("A project needs a name")
    tx.t.projects[id] = merged(Project.serializer(), old, f).copy(updatedAt = tx.now)
}

private fun delProject(tx: Tx, id: String) {
    val p = tx.t.projects[id] ?: return
    if (!p.isLive) return
    tx.needProject(id)
    if (p.isInbox) throw OpError("The inbox cannot be deleted")
    if (p.ownerId != tx.userId) throw OpError("Only the owner can delete a project")
    if (tx.t.members.values.any { it.isLive && it.projectId == id && it.userId != tx.userId }) throw OpError("Remove everyone it is shared with before deleting it")
    // The server tombstones everything inside and then this user's membership,
    // which is the signal to forget the project; do the forgetting right away.
    tx.t.purgeProject(id)
}

private fun putMember(tx: Tx, id: String, raw: JsonObject?) {
    val m = tx.live(tx.t.members, id)
    if (m == null || m.userId != tx.userId) throw OpError("No such membership")
    val f = sanitize("members", raw)
    val access = (f["mcpAccess"] as? JsonPrimitive)?.contentOrNull
    if ("mcpAccess" in f && access !in MCP_ACCESS) throw OpError("mcpAccess is rw, ro or none")
    tx.t.members[id] = merged(Member.serializer(), m, f).copy(updatedAt = tx.now)
}

private fun delMember(tx: Tx, id: String) {
    val m = tx.live(tx.t.members, id) ?: return
    if (m.userId != tx.userId) throw OpError("No such membership")
    if (m.role == "owner") throw OpError("The owner cannot leave; delete the project or hand it over first")
    tx.t.purgeProject(m.projectId)
}

private fun putSection(tx: Tx, id: String, raw: JsonObject?) {
    val f = sanitize("sections", raw).toMutableMap()
    val old = tx.t.sections[id]
    if (old != null && !old.isLive) throw OpError("The section was deleted")
    if (old == null) {
        val projectId = tx.needProject(str(f["projectId"]))
        val name = (str(f["name"]) ?: throw OpError("Section name is missing")).jsTrim()
        if (name.isEmpty()) throw OpError("A section needs a name")
        tx.t.sections[id] = merged(Section.serializer(), Section(id = id, createdAt = tx.now), f)
            .copy(id = id, deletedAt = null, name = name, projectId = projectId, updatedAt = tx.now)
        return
    }
    tx.needProject(old.projectId)
    f.remove("projectId") // sections do not change project
    if ("name" in f && (str(f["name"]) ?: throw OpError("Section name is missing")).jsTrim().isEmpty()) throw OpError("A section needs a name")
    tx.t.sections[id] = merged(Section.serializer(), old, f).copy(updatedAt = tx.now)
}

private fun restoreSection(tx: Tx, id: String) {
    val s = tx.t.sections[id] ?: throw OpError("No such section")
    if (!tx.isMember(s.projectId) || tx.live(tx.t.projects, s.projectId) == null) throw OpError("No such section")
    if (s.isLive) return
    tx.t.sections[id] = s.copy(deletedAt = null, updatedAt = tx.now)
}

private fun delSection(tx: Tx, id: String) {
    val s = tx.t.sections[id] ?: return
    if (!s.isLive) return
    tx.needProject(s.projectId)
    tx.t.sections[id] = s.copy(deletedAt = tx.now, updatedAt = tx.now)
    for (task in tx.t.tasks.values.filter { it.sectionId == id && it.isLive }) tx.put(task.copy(deletedAt = tx.now))
}

/** Rename (or with `to` null, remove) a label on every task the user can see. */
private fun relabel(tx: Tx, from: String, to: String?) {
    for (task in tx.t.tasks.values.filter { from in it.labels }) {
        tx.put(task.copy(labels = if (to == null) task.labels.filter { it != from } else task.labels.map { if (it == from) to else it }))
    }
}

private fun cleanName(f: MutableMap<String, JsonElement>, label: Boolean) {
    val name = (str(f["name"]) ?: throw OpError("Name is missing")).jsTrim()
    if (name.length > 200) throw OpError("Name is too long")
    if (name.isEmpty()) throw OpError("A name is needed")
    f["name"] = JsonPrimitive(if (label) name.collapseSpaces().replace(' ', '_') else name)
}

private fun putLabel(tx: Tx, id: String, raw: JsonObject?) {
    val f = sanitize("labels", raw).toMutableMap()
    val old = tx.t.labels[id]
    if (old != null && (old.userId != tx.userId || !old.isLive)) throw OpError("No such row")
    if (old == null || "name" in f) cleanName(f, label = true)
    val row = merged(Label.serializer(), old ?: Label(id = id), f).copy(userId = tx.userId, updatedAt = tx.now)
    tx.t.labels[id] = row
    if (old != null && "name" in f && old.name != row.name) relabel(tx, old.name, row.name)
}

private fun putFilter(tx: Tx, id: String, raw: JsonObject?) {
    val f = sanitize("filters", raw).toMutableMap()
    val old = tx.t.filters[id]
    if (old != null && (old.userId != tx.userId || !old.isLive)) throw OpError("No such row")
    if (old == null || "name" in f) cleanName(f, label = false)
    if (old == null && str(f["query"]) == null) throw OpError("Filter query is missing")
    tx.t.filters[id] = merged(Filter.serializer(), old ?: Filter(id = id), f).copy(userId = tx.userId, updatedAt = tx.now)
}

private fun putComment(tx: Tx, id: String, raw: JsonObject?) {
    val f = sanitize("comments", raw)
    val old = tx.t.comments[id]
    if (old != null && !old.isLive) throw OpError("The comment was deleted")
    if (old != null) {
        if (old.userId != tx.userId) throw OpError("Only the author can edit a comment")
        tx.needProject(old.projectId)
        tx.t.comments[id] = old.copy(content = str(f["content"]) ?: old.content, updatedAt = tx.now)
        return
    }
    var projectId = str(f["projectId"])
    val taskId = str(f["taskId"])
    if (!taskId.isNullOrEmpty()) projectId = needTask(tx, taskId).projectId
    projectId = tx.needProject(projectId)
    val c = merged(Comment.serializer(), Comment(id = id, createdAt = tx.now), f)
        .copy(id = id, deletedAt = null, projectId = projectId, taskId = taskId?.ifEmpty { null }, userId = tx.userId, updatedAt = tx.now)
    if (c.attachment != null && !c.attachment.key.startsWith("att/${tx.userId}/")) throw OpError("The attachment is malformed")
    if (c.content.jsTrim().isEmpty() && c.attachment == null) throw OpError("The comment is empty")
    tx.t.comments[id] = c
}

private fun delComment(tx: Tx, id: String) {
    val c = tx.t.comments[id] ?: return
    if (!c.isLive) return
    tx.needProject(c.projectId)
    if (c.userId != tx.userId && tx.t.projects[c.projectId]?.ownerId != tx.userId) throw OpError("Only the author can delete a comment")
    tx.t.comments[id] = c.copy(deletedAt = tx.now, updatedAt = tx.now)
}

private fun putReminder(tx: Tx, id: String, raw: JsonObject?) {
    val f = sanitize("reminders", raw)
    val old = tx.t.reminders[id]
    if (old != null && (old.userId != tx.userId || !old.isLive)) throw OpError("No such reminder")
    var r = merged(Reminder.serializer(), old ?: Reminder(id = id, kind = ""), f).copy(userId = tx.userId, firedAt = null, updatedAt = tx.now)
    if (old != null) r = r.copy(taskId = old.taskId)
    needTask(tx, r.taskId)
    r = when (r.kind) {
        "at" -> {
            if (!AT_RE.matches(r.at ?: "")) throw OpError("at must be YYYY-MM-DDTHH:MM")
            r.copy(minutesBefore = null)
        }
        "before" -> {
            if (r.minutesBefore == null || r.minutesBefore < 0) throw OpError("minutesBefore is missing")
            r.copy(at = null)
        }
        else -> throw OpError("Unknown reminder kind")
    }
    tx.t.reminders[id] = r
}

private fun putSettings(tx: Tx, id: String, raw: JsonObject?) {
    if (id != tx.userId) throw OpError("No such settings")
    val data = raw?.get("data") as? JsonObject ?: throw OpError("data must be an object")
    val old = tx.t.settings[id]
    val merged = LinkedHashMap<String, JsonElement>(old?.data ?: emptyMap())
    for ((k, v) in data) {
        // notify merges one level deeper, so switching one kind leaves the others alone.
        val was = merged[k]
        merged[k] = if (k == "notify" && v is JsonObject && was is JsonObject) JsonObject(was + v) else v
    }
    tx.t.settings[id] = Settings(
        id = id, seq = old?.seq ?: 0, updatedAt = tx.now, userId = tx.userId,
        data = JsonObject(merged),
    )
}

/**
 * Apply one op as `userId` at time `now`. Throws [OpError] with the server's
 * wording when the server would refuse it.
 */
fun applyOp(t: Tables, op: Op, userId: String, now: Long) {
    if (op.id.isEmpty() || op.id.length > 200) throw OpError("Bad op")
    val tx = Tx(t, userId, now)
    when ("${op.table}.${op.op}") {
        "tasks.put" -> putTask(tx, op.id, op.fields)
        "tasks.del" -> delTask(tx, op.id)
        "tasks.restore" -> restoreTask(tx, op.id)
        "tasks.complete" -> completeTask(tx, op.id, op.at, op.today, op.checkDue, op.due)
        "projects.put" -> putProject(tx, op.id, op.fields)
        "projects.del" -> delProject(tx, op.id)
        "members.put" -> putMember(tx, op.id, op.fields)
        "members.del" -> delMember(tx, op.id)
        "sections.put" -> putSection(tx, op.id, op.fields)
        "sections.del" -> delSection(tx, op.id)
        "sections.restore" -> restoreSection(tx, op.id)
        "labels.put" -> putLabel(tx, op.id, op.fields)
        "labels.del" -> {
            val old = tx.t.labels[op.id]
            if (old != null && old.isLive) {
                if (old.userId != userId) throw OpError("No such row")
                t.labels[op.id] = old.copy(deletedAt = now, updatedAt = now)
                relabel(tx, old.name, null)
            }
        }
        "filters.put" -> putFilter(tx, op.id, op.fields)
        "filters.del" -> {
            val old = t.filters[op.id]
            if (old != null && old.isLive) {
                if (old.userId != userId) throw OpError("No such row")
                t.filters[op.id] = old.copy(deletedAt = now, updatedAt = now)
            }
        }
        "comments.put" -> putComment(tx, op.id, op.fields)
        "comments.del" -> delComment(tx, op.id)
        "reminders.put" -> putReminder(tx, op.id, op.fields)
        "reminders.del" -> {
            val old = t.reminders[op.id]
            if (old != null && old.isLive) {
                if (old.userId != userId) throw OpError("No such row")
                t.reminders[op.id] = old.copy(deletedAt = now, updatedAt = now)
            }
        }
        "settings.put" -> putSettings(tx, op.id, op.fields)
        else -> throw OpError("Unsupported op ${op.table}.${op.op}")
    }
}
