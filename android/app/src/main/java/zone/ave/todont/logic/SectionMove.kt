// Where a section header dragged up or down a project's list lands. Pure:
// the screen gives the list's rows and the y of each place the section can
// go, and gets back which place the finger is at and the new sortOrders.

package zone.ave.todont.logic

import kotlin.math.abs

/** The index just past the section header at `rows[from]` and the rows under it (its tasks and its "Add task" line). */
fun sectionEnd(rows: List<InsertRow>, from: Int): Int {
    var end = from + 1
    while (end < rows.size && rows[end].kind != InsertRowKind.Section) end++
    return end
}

/** `rows` without the section at `from` and everything in it: the list a dragged section is dropped back into. */
fun withoutSection(rows: List<InsertRow>, from: Int): List<InsertRow> = rows.subList(0, from) + rows.subList(sectionEnd(rows, from), rows.size)

/**
 * The boundaries in `rows` a section can be dropped at, in order: before
 * each section header, then after the last section. Gap `k` puts the section
 * `k`th among the others. The loose tasks at the top stay above every section,
 * so with no other section left the only gap is under them.
 */
fun sectionGaps(rows: List<InsertRow>): List<Int> =
    rows.indices.filter { rows[it].kind == InsertRowKind.Section } + rows.size

/**
 * The gap closest to `y`, given each gap's y. While the finger hovers about
 * halfway between two gaps it stays in `held` (the gap it was in last, or -1)
 * until another is closer by more than `margin`, so the guide doesn't flicker.
 */
fun nearestGap(ys: List<Float>, y: Float, held: Int, margin: Float): Int {
    if (ys.isEmpty()) return -1
    val best = ys.indices.minBy { abs(ys[it] - y) }
    if (held !in ys.indices || held == best) return best
    return if (abs(ys[held] - y) <= abs(ys[best] - y) + margin) held else best
}

/**
 * The new sortOrders when section `movedId` goes to gap `gap` among the
 * others. `sections` are every section of the project as (id, sortOrder), in
 * the order shown. Empty when the section would stay where it is.
 */
fun sectionMove(sections: List<Pair<String, Double>>, movedId: String, gap: Int): Map<String, Double> {
    val from = sections.indexOfFirst { it.first == movedId }
    if (from < 0) return emptyMap()
    val others = sections.filterIndexed { i, _ -> i != from }
    val at = gap.coerceIn(0, others.size)
    if (at == from) return emptyMap()
    val above = others.getOrNull(at - 1)?.second
    val below = others.getOrNull(at)?.second
    if (above == null || below == null || above < below) return mapOf(movedId to orderBetween(above, below))
    // The neighbors share a sortOrder (the list falls back on creation time there), so nothing fits between: number them all afresh.
    val order = others.toMutableList().apply { add(at, sections[from]) }
    return order.mapIndexedNotNull { i, (id, old) -> (i + 1.0).takeIf { it != old }?.let { id to it } }.toMap()
}
