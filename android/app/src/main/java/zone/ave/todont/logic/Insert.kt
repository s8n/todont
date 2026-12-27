// Where a new item goes when the add button is dragged into a project's
// list. Pure: the screen turns its lines into InsertRows and a pointer
// position into a boundary, and gets back what to create and next to what.

package zone.ave.todont.logic

enum class InsertRowKind { Task, Section, AddTask }

/** One line of a project's list as the insert logic sees it. */
data class InsertRow(
    val kind: InsertRowKind,
    /** The task's or the section's id; null for a section's "Add task" line. */
    val id: String? = null,
    /** 0 for a top-level task, 1 for its subtasks, and so on. */
    val depth: Int = 0,
    /** The section a task or an "Add task" line belongs to. */
    val sectionId: String? = null,
    /** A section header whose tasks are folded away. */
    val collapsed: Boolean = false,
)

sealed interface InsertTarget {
    /**
     * A new task. `afterId` and `beforeId` are the siblings it lands between
     * (null where there is none); `asSubtask` says it becomes a subtask of
     * the row right above the guide rather than a sibling further out.
     */
    data class Task(
        val sectionId: String?,
        val parentId: String?,
        val depth: Int,
        val afterId: String?,
        val beforeId: String?,
        val asSubtask: Boolean,
    ) : InsertTarget

    /** A new section between two others (null where there is none). */
    data class Section(val afterId: String?, val beforeId: String?) : InsertTarget
}

/**
 * The target for a guide between `rows[boundary - 1]` and `rows[boundary]`.
 *
 * `depthShift` is how many levels the finger has moved right (positive) or
 * left of the row above; the result is kept between the shallowest depth the
 * position allows (the row below must stay where it is in the tree) and one
 * level under the row above. `pastEnd` means the finger is in the empty space
 * under the last row.
 *
 * Below a section's "Add task" line, below a folded section, and past the end
 * of the list the target is a new section.
 *
 * Moving right stops at `maxDepth` (see [maxDropDepth]); where the position
 * itself needs more (right above a subtask), the target is deeper than that
 * and [dropAllowed] turns it down.
 */
fun insertTarget(rows: List<InsertRow>, boundary: Int, depthShift: Int = 0, pastEnd: Boolean = false, maxDepth: Int = Int.MAX_VALUE): InsertTarget {
    val b = boundary.coerceIn(0, rows.size)
    val above = rows.getOrNull(b - 1)
    val below = rows.getOrNull(b)
    fun sectionId(r: InsertRow?) = r?.takeIf { it.kind == InsertRowKind.Section }?.id
    fun taskId(r: InsertRow?, depth: Int, section: String?) = r?.takeIf { it.kind == InsertRowKind.Task && it.depth == depth && it.sectionId == section }?.id

    return when {
        above == null -> InsertTarget.Task(null, null, 0, null, taskId(below, 0, null), false)
        above.kind == InsertRowKind.AddTask -> InsertTarget.Section(above.sectionId, sectionId(below))
        above.kind == InsertRowKind.Section ->
            if (above.collapsed) InsertTarget.Section(above.id, sectionId(below))
            else InsertTarget.Task(above.id, null, 0, null, taskId(below, 0, above.id), false)
        below == null && pastEnd -> InsertTarget.Section(rows.lastOrNull { it.kind == InsertRowKind.Section }?.id, null)
        else -> {
            val min = if (below?.kind == InsertRowKind.Task) below.depth else 0
            val lowest = minOf(min, above.depth + 1)
            val depth = (above.depth + depthShift).coerceIn(lowest, maxOf(lowest, minOf(above.depth + 1, maxDepth)))
            // Walking up from the guide: the first row at the new depth is the previous sibling, the first one shallower is the parent.
            var afterId: String? = null
            var parentId: String? = null
            for (i in b - 1 downTo 0) {
                val r = rows[i]
                if (r.kind != InsertRowKind.Task) break
                if (r.depth == depth && afterId == null) afterId = r.id
                if (r.depth < depth) { parentId = r.id; break }
            }
            var beforeId: String? = null
            for (i in b until rows.size) {
                val r = rows[i]
                if (r.kind != InsertRowKind.Task || r.depth < depth) break
                if (r.depth == depth) { beforeId = r.id; break }
            }
            InsertTarget.Task(above.sectionId, parentId, depth, afterId, beforeId, depth == above.depth + 1)
        }
    }
}

/**
 * The sortOrder for a row placed right after the sibling with `afterOrder`
 * (null: before all of them), given every sibling's sortOrder, shown or not.
 */
fun insertOrder(afterOrder: Double?, siblingOrders: Collection<Double>): Double =
    if (afterOrder == null) orderBetween(null, siblingOrders.minOrNull())
    else orderBetween(afterOrder, siblingOrders.filter { it > afterOrder }.minOrNull())

/** A task's sibling as [dropOrder] sees it; `open` also covers a just-completed task still shown in place. */
data class Sibling(val id: String, val order: Double, val open: Boolean)

/**
 * The sortOrder for a task put where `target` says, among `siblings` (not
 * including the task itself). Completed tasks are listed after the open ones,
 * so their order says nothing about where an open task goes; and with no
 * neighbor at all (under a collapsed parent) the children are hidden. Either
 * way the task goes after the open siblings. The web app does the same.
 */
fun dropOrder(target: InsertTarget.Task, siblings: List<Sibling>): Double {
    val after = siblings.firstOrNull { it.id == target.afterId }
    val before = siblings.firstOrNull { it.id == target.beforeId }
    val all = siblings.map { it.order }
    if (after?.open == false || before?.open == false || (after == null && before == null)) {
        return insertOrder(siblings.filter { it.open }.maxOfOrNull { it.order }, all)
    }
    return insertOrder(after?.order, all)
}

/** [dropOrder] as an index among `siblings`, which are in the order shown, for a task that is moved (see [placeOrders]). */
fun dropIndex(target: InsertTarget.Task, siblings: List<Sibling>): Int {
    val after = siblings.indexOfFirst { it.id == target.afterId }
    val before = siblings.indexOfFirst { it.id == target.beforeId }
    if (siblings.getOrNull(after)?.open == false || siblings.getOrNull(before)?.open == false || (after < 0 && before < 0)) {
        return siblings.indexOfLast { it.open } + 1
    }
    return if (after >= 0) after + 1 else before
}

/** The index just past `rows[from]` and the rows shown under it (its subtasks, theirs, and so on). */
fun subtreeEnd(rows: List<InsertRow>, from: Int): Int {
    val depth = rows[from].depth
    var end = from + 1
    while (end < rows.size && rows[end].kind == InsertRowKind.Task && rows[end].depth > depth) end++
    return end
}

/** `rows` without the task at `from` and its subtree: the list a dragged task is dropped back into. */
fun withoutSubtree(rows: List<InsertRow>, from: Int): List<InsertRow> = rows.subList(0, from) + rows.subList(subtreeEnd(rows, from), rows.size)

/**
 * Where the task at `rows[from]` lands when dragged to `boundary`, a gap in
 * [withoutSubtree]: its own subtasks travel with it and so are no place to
 * put it. The depth rules are those of [insertTarget]. Null between sections,
 * where only a section could go.
 */
fun moveTarget(rows: List<InsertRow>, from: Int, boundary: Int, depthShift: Int, maxDepth: Int = Int.MAX_VALUE): InsertTarget.Task? =
    insertTarget(withoutSubtree(rows, from), boundary, depthShift, maxDepth = maxDepth) as? InsertTarget.Task

/** The shift that keeps a task dragged from `rows[from]` at its own depth while it is still in its own gap. */
fun startShift(rows: List<InsertRow>, from: Int): Int = rows[from].depth - (rows.getOrNull(from - 1)?.takeIf { it.kind == InsertRowKind.Task }?.depth ?: 0)

/**
 * Subtasks go one level deep: a task can only go under a top-level task, and
 * one with subtasks of its own can't go under another task at all. A task
 * nested deeper from before this rule may stay where it is. `depth` is where
 * the task is now (0 for a new one). The web app does the same.
 */
fun maxDropDepth(depth: Int, hasSubtasks: Boolean): Int = maxOf(if (hasSubtasks) 0 else 1, depth)

/** Whether a task under `parentId` (null: top level) may be put at `target`; see [maxDropDepth]. */
fun dropAllowed(target: InsertTarget.Task, parentId: String?, hasSubtasks: Boolean): Boolean =
    target.parentId == parentId || target.parentId == null || (!hasSubtasks && target.depth == 1)

/**
 * Where a card dragged on the board lands: at `gap` among the column's open
 * cards (`open`, which includes the card itself while it is over its own
 * column). Always a top-level task: a card only counts its subtasks, so one
 * dropped into another would seem to vanish. Null where it already is.
 */
fun boardTarget(open: List<String>, cardId: String, gap: Int, sectionId: String?): InsertTarget.Task? {
    val g = gap.coerceIn(0, open.size)
    val at = open.indexOf(cardId)
    if (at >= 0 && (g == at || g == at + 1)) return null
    return InsertTarget.Task(sectionId, null, 0, open.getOrNull(g - 1), open.getOrNull(g), false)
}
