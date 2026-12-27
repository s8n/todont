// Port of packages/shared/src/tree.ts.
//
// Working with the task tree: finding subtasks, and building the ops for
// "Duplicate to…". The duplicate is made of ordinary put ops with fresh ids,
// so it works offline and syncs like any other edit.

package zone.ave.todont.logic

import zone.ave.todont.data.JCompact
import zone.ave.todont.data.Op
import zone.ave.todont.data.Recurrence
import zone.ave.todont.data.Task
import zone.ave.todont.data.isLive
import zone.ave.todont.data.newId
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.math.floor

val bySortOrder: Comparator<Task> =
    compareBy<Task> { it.sortOrder }.thenBy { it.createdAt }.thenBy { it.id }

/** Map from parent id to its live children, sorted. */
fun childrenIndex(tasks: Iterable<Task>): Map<String, List<Task>> {
    val idx = HashMap<String, MutableList<Task>>()
    for (t in tasks) {
        if (!t.isLive || t.parentId.isNullOrEmpty()) continue
        idx.getOrPut(t.parentId) { ArrayList() }.add(t)
    }
    for (list in idx.values) list.sortWith(bySortOrder)
    return idx
}

/** All live descendants of a task, parents before children. */
fun descendants(rootId: String, index: Map<String, List<Task>>): List<Task> {
    val out = ArrayList<Task>()
    // The server refuses loops, but a half-synced tree must not hang the app.
    val seen = HashSet<String>().apply { add(rootId) }
    fun walk(id: String) {
        for (c in index[id] ?: emptyList()) {
            if (!seen.add(c.id)) continue
            out.add(c)
            walk(c.id)
        }
    }
    walk(rootId)
    return out
}

data class DuplicateTarget(
    val projectId: String,
    val sectionId: String?,
    val parentId: String?,
    /** sortOrder for the first copied top-level task; later ones count up from it. */
    val sortOrder: Double,
)

/**
 * Ops that deep-copy `root` and everything under it to `target`.
 * Copies are uncompleted; an assignee is kept only inside the same project.
 */
fun duplicateOps(
    root: Task,
    index: Map<String, List<Task>>,
    target: DuplicateTarget,
    now: Long,
    /** Copy only the root's subtasks, as top-level tasks at the target. */
    subtasksOnly: Boolean = false,
    makeId: () -> String = ::newId,
): List<Op> {
    val ops = ArrayList<Op>()
    var topOrder = target.sortOrder

    fun copy(src: Task, parentId: String?, top: Boolean) {
        val id = makeId()
        ops.add(
            Op(
                op = "put",
                table = "tasks",
                id = id,
                fields = buildJsonObject {
                    put("projectId", target.projectId)
                    put("sectionId", target.sectionId)
                    put("parentId", parentId)
                    put("title", src.title)
                    put("description", src.description)
                    put("priority", src.priority)
                    put("labels", JsonArray(src.labels.map { JsonPrimitive(it) }))
                    put("dueDate", src.dueDate)
                    put("dueTime", src.dueTime)
                    put("recurrence", src.recurrence?.let { JCompact.encodeToJsonElement(Recurrence.serializer(), it) } ?: JsonNull)
                    put("deadline", src.deadline)
                    put("durationMin", src.durationMin)
                    put("assigneeId", if (src.projectId == target.projectId) src.assigneeId else null)
                    put("sortOrder", if (top) topOrder++ else src.sortOrder)
                    put("collapsed", src.collapsed)
                    put("completedAt", JsonNull)
                    put("completedBy", JsonNull)
                    put("createdAt", now)
                },
            ),
        )
        for (child in index[src.id] ?: emptyList()) copy(child, id, false)
    }

    if (subtasksOnly) {
        for (child in index[root.id] ?: emptyList()) copy(child, target.parentId, true)
    } else {
        copy(root, target.parentId, true)
    }
    return ops
}

/** A sortOrder that places a row after everything in `siblings`. */
fun orderAfter(siblings: Iterable<Double>): Double {
    var max = 0.0
    for (s in siblings) if (s > max) max = s
    return floor(max) + 1
}

/** A sortOrder between two neighbors (either may be missing). */
fun orderBetween(before: Double?, after: Double?): Double {
    if (before == null && after == null) return 1.0
    if (before == null) return after!! - 1
    if (after == null) return before + 1
    return (before + after) / 2
}

/**
 * The new sortOrders, by id, when `movedId` goes to index `at` among `others`
 * (its siblings without it, as (id, sortOrder) in the order shown). Usually
 * just its own. Where the neighbors share a sortOrder, as after two devices
 * added a row while offline, nothing fits between them, so all are numbered
 * afresh. The web app does the same.
 */
fun placeOrders(others: List<Pair<String, Double>>, movedId: String, at: Int): Map<String, Double> {
    val before = others.getOrNull(at - 1)?.second
    val after = others.getOrNull(at)?.second
    val order = orderBetween(before, after)
    if ((before == null || before < order) && (after == null || order < after)) return mapOf(movedId to order)
    val old = others.toMap()
    val ids = others.map { it.first }.toMutableList().apply { add(at, movedId) }
    return ids.mapIndexedNotNull { i, id -> (i + 1.0).takeIf { it != old[id] }?.let { id to it } }.toMap()
}
