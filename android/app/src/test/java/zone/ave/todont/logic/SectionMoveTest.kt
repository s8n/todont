package zone.ave.todont.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SectionMoveTest {
    private fun task(id: String, depth: Int = 0, section: String? = null) = InsertRow(InsertRowKind.Task, id, depth, section)
    private fun head(id: String, collapsed: Boolean = false) = InsertRow(InsertRowKind.Section, id, collapsed = collapsed)
    private fun add(section: String) = InsertRow(InsertRowKind.AddTask, sectionId = section)

    // 0 loose
    // 1 [dairy]
    // 2 milk
    // 3   oat
    // 4 + add
    // 5 [frozen] (folded)
    // 6 [bakery]
    // 7 + add
    private val rows = listOf(
        task("loose"),
        head("dairy"), task("milk", section = "dairy"), task("oat", 1, "dairy"), add("dairy"),
        head("frozen", collapsed = true),
        head("bakery"), add("bakery"),
    )

    @Test
    fun aSectionEndsAtTheNextHeaderOrTheEndOfTheList() {
        assertEquals(5, sectionEnd(rows, 1))
        assertEquals(6, sectionEnd(rows, 5))
        assertEquals(8, sectionEnd(rows, 6))
    }

    @Test
    fun takingASectionOutTakesItsTasksAndAddLine() {
        assertEquals(listOf(task("loose"), head("frozen", true), head("bakery"), add("bakery")), withoutSection(rows, 1))
        assertEquals(rows.subList(0, 6), withoutSection(rows, 6))
    }

    @Test
    fun gapsAreBeforeEachSectionAndAfterTheLastButNeverAmongTheLooseTasks() {
        assertEquals(listOf(1, 5, 6, 8), sectionGaps(rows))
        // Dairy picked up: before frozen, before bakery, at the end.
        assertEquals(listOf(1, 2, 4), sectionGaps(withoutSection(rows, 1)))
        // The only section picked up: it can only go back under the loose tasks.
        val one = listOf(task("loose"), head("dairy"), add("dairy"))
        assertEquals(listOf(1), sectionGaps(withoutSection(one, 1)))
        // No loose tasks: the first gap is the top of the list.
        assertEquals(listOf(0, 1, 2), sectionGaps(listOf(head("a"), head("b"))))
    }

    @Test
    fun theNearestGapWinsUnlessTheHeldOneIsAlmostAsNear() {
        val ys = listOf(100f, 300f, 500f)
        assertEquals(0, nearestGap(ys, 0f, -1, 20f))
        assertEquals(1, nearestGap(ys, 250f, -1, 20f))
        assertEquals(2, nearestGap(ys, 900f, -1, 20f))
        // Just past halfway from 0 to 1: still 0, until clearly nearer to 1.
        assertEquals(0, nearestGap(ys, 210f, 0, 20f))
        assertEquals(1, nearestGap(ys, 225f, 0, 20f))
        assertEquals(1, nearestGap(ys, 190f, 1, 20f))
        assertEquals(-1, nearestGap(emptyList(), 0f, -1, 20f))
    }

    private val sections = listOf("a" to 1.0, "b" to 2.0, "c" to 3.0, "d" to 4.0)

    @Test
    fun droppingWhereItStartedChangesNothing() {
        // b is second; among the others (a, c, d) gap 1 is between a and c.
        assertTrue(sectionMove(sections, "b", 1).isEmpty())
        assertTrue(sectionMove(sections, "a", 0).isEmpty())
        assertTrue(sectionMove(sections, "d", 3).isEmpty())
        assertTrue(sectionMove(sections, "gone", 0).isEmpty())
    }

    @Test
    fun theMovedSectionGetsAnOrderBetweenItsNewNeighbors() {
        assertEquals(mapOf("b" to 0.0), sectionMove(sections, "b", 0))
        assertEquals(mapOf("b" to 3.5), sectionMove(sections, "b", 2))
        assertEquals(mapOf("b" to 5.0), sectionMove(sections, "b", 3))
        assertEquals(mapOf("d" to 1.5), sectionMove(sections, "d", 1))
        assertEquals(mapOf("a" to 5.0), sectionMove(sections, "a", 9))
    }

    @Test
    fun neighborsThatShareAnOrderAreNumberedAfresh() {
        val tied = listOf("a" to 1.0, "b" to 1.0, "c" to 1.0)
        // c between a and b: every section gets its place number, but only changed ones are written.
        assertEquals(mapOf("c" to 2.0, "b" to 3.0), sectionMove(tied, "c", 1))
    }
}
