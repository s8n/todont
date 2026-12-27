package zone.ave.todont.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class InsertTest {
    private fun task(id: String, depth: Int = 0, section: String? = null) = InsertRow(InsertRowKind.Task, id, depth, section)
    private fun head(id: String, collapsed: Boolean = false) = InsertRow(InsertRowKind.Section, id, collapsed = collapsed)
    private fun add(section: String) = InsertRow(InsertRowKind.AddTask, sectionId = section)

    // 0 lasagna
    // 1   mince
    // 2   bechamel
    // 3     butter
    // 4 curry
    // 5 [dairy]
    // 6 milk
    // 7 + add
    // 8 [frozen] (folded)
    // 9 [bakery]
    // 10 + add
    private val rows = listOf(
        task("lasagna"), task("mince", 1), task("bechamel", 1), task("butter", 2), task("curry"),
        head("dairy"), task("milk", section = "dairy"), add("dairy"),
        head("frozen", collapsed = true),
        head("bakery"), add("bakery"),
    )

    private fun at(boundary: Int, shift: Int = 0, pastEnd: Boolean = false) = insertTarget(rows, boundary, shift, pastEnd)

    @Test
    fun topOfTheListIsTheFirstLooseTask() {
        assertEquals(InsertTarget.Task(null, null, 0, null, "lasagna", false), at(0))
        // Nothing can be a subtask of nothing.
        assertEquals(InsertTarget.Task(null, null, 0, null, "lasagna", false), at(0, shift = 2))
    }

    @Test
    fun underATaskWithSubtasksTheNewOneIsItsFirstSubtask() {
        // Between lasagna and its first subtask there is no shallower place.
        assertEquals(InsertTarget.Task(null, "lasagna", 1, null, "mince", true), at(1))
        assertEquals(InsertTarget.Task(null, "lasagna", 1, null, "mince", true), at(1, shift = -3))
    }

    @Test
    fun betweenSiblingsItIsASiblingAndFurtherRightASubtask() {
        assertEquals(InsertTarget.Task(null, "lasagna", 1, "mince", "bechamel", false), at(2))
        assertEquals(InsertTarget.Task(null, "mince", 2, null, null, true), at(2, shift = 1))
        // One level is the most: there is no depth 3 under mince.
        assertEquals(InsertTarget.Task(null, "mince", 2, null, null, true), at(2, shift = 5))
    }

    @Test
    fun afterTheLastSubtaskDraggingLeftMovesOutLevelByLevel() {
        // Under butter (depth 2), above curry (depth 0).
        assertEquals(InsertTarget.Task(null, "bechamel", 2, "butter", null, false), at(4))
        assertEquals(InsertTarget.Task(null, "butter", 3, null, null, true), at(4, shift = 1))
        assertEquals(InsertTarget.Task(null, "lasagna", 1, "bechamel", null, false), at(4, shift = -1))
        assertEquals(InsertTarget.Task(null, null, 0, "lasagna", "curry", false), at(4, shift = -2))
        assertEquals(InsertTarget.Task(null, null, 0, "lasagna", "curry", false), at(4, shift = -9))
    }

    @Test
    fun theEndOfTheLooseTasksStaysOutsideTheSectionBelow() {
        assertEquals(InsertTarget.Task(null, null, 0, "curry", null, false), at(5))
        assertEquals(InsertTarget.Task(null, "curry", 1, null, null, true), at(5, shift = 1))
    }

    @Test
    fun underASectionHeaderTheTaskOpensThatSection() {
        assertEquals(InsertTarget.Task("dairy", null, 0, null, "milk", false), at(6))
        assertEquals(InsertTarget.Task("dairy", null, 0, "milk", null, false), at(7))
        assertEquals(InsertTarget.Task("dairy", "milk", 1, null, null, true), at(7, shift = 1))
        // An empty, open section.
        assertEquals(InsertTarget.Task("bakery", null, 0, null, null, false), at(10))
    }

    @Test
    fun theGapBetweenSectionsIsANewSection() {
        assertEquals(InsertTarget.Section("dairy", "frozen"), at(8))
        // A folded section has no rows to add a task among.
        assertEquals(InsertTarget.Section("frozen", "bakery"), at(9))
        assertEquals(InsertTarget.Section("bakery", null), at(11))
        assertEquals(InsertTarget.Section("bakery", null), at(99, pastEnd = true))
    }

    @Test
    fun aListWithoutSectionsOffersOneOnlyPastItsEnd() {
        val plain = listOf(task("a"), task("b"))
        assertEquals(InsertTarget.Task(null, null, 0, "b", null, false), insertTarget(plain, 2))
        assertEquals(InsertTarget.Section(null, null), insertTarget(plain, 2, pastEnd = true))
        assertEquals(InsertTarget.Task(null, null, 0, null, null, false), insertTarget(emptyList(), 0))
    }

    @Test
    fun subtasksGoOneLevelDeep() {
        // Under the (older, deeper) butter, a task without subtasks goes no deeper than a subtask of lasagna.
        assertEquals(InsertTarget.Task(null, "lasagna", 1, "bechamel", null, false), insertTarget(rows, 4, 3, maxDepth = maxDropDepth(0, false)))
        // One with subtasks stays at the top level, unless the place itself needs more (right above a subtask).
        assertEquals(InsertTarget.Task(null, null, 0, "lasagna", "curry", false), insertTarget(rows, 4, 1, maxDepth = maxDropDepth(0, true)))
        assertEquals(InsertTarget.Task(null, "lasagna", 1, null, "mince", true), insertTarget(rows, 1, 1, maxDepth = maxDropDepth(0, true)))
        assertEquals(false, dropAllowed(InsertTarget.Task(null, "lasagna", 1, null, "mince", true), null, hasSubtasks = true))
        assertEquals(true, dropAllowed(InsertTarget.Task(null, "lasagna", 1, null, "mince", true), null, hasSubtasks = false))
        assertEquals(false, dropAllowed(InsertTarget.Task(null, "bechamel", 2, null, null, true), null, hasSubtasks = false))
        // Nested deeper before the rule: it may stay under its parent.
        assertEquals(true, dropAllowed(InsertTarget.Task(null, "bechamel", 2, null, null, true), "bechamel", hasSubtasks = false))
        assertEquals(2, maxDropDepth(2, false))
    }

    @Test
    fun theOrderLandsBetweenTheNeighbors() {
        assertEquals(1.5, insertOrder(1.0, listOf(1.0, 2.0, 3.0)), 0.0)
        assertEquals(4.0, insertOrder(3.0, listOf(1.0, 2.0, 3.0)), 0.0)
        assertEquals(0.0, insertOrder(null, listOf(1.0, 2.0)), 0.0)
        assertEquals(1.0, insertOrder(null, emptyList()), 0.0)
        // A sibling that is not on screen (completed, hidden) still counts.
        assertEquals(1.25, insertOrder(1.0, listOf(1.0, 1.5, 2.0)), 0.0)
    }

    @Test
    fun aDropNextToACompletedTaskGoesAfterTheOpenOnes() {
        // B(2) and C(3) open, A(1) completed and listed last: B, C, A.
        val sibs = listOf(Sibling("a", 1.0, false), Sibling("b", 2.0, true), Sibling("c", 3.0, true))
        fun at(after: String?, before: String?) = dropOrder(InsertTarget.Task(null, null, 0, after, before, false), sibs)
        assertEquals(4.0, at("c", "a"), 0.0) // between C and A
        assertEquals(4.0, at("a", null), 0.0) // under A
        assertEquals(0.0, at(null, "b"), 0.0) // above B: first
        assertEquals(2.5, at("b", "c"), 0.0)
        // Under a collapsed parent, no neighbors: after the hidden open children.
        assertEquals(4.0, at(null, null), 0.0)
        assertEquals(1.0, dropOrder(InsertTarget.Task(null, "p", 1, null, null, true), emptyList()), 0.0)
    }

    // Dragging an existing task: rows are the list without the dragged task and its subtasks.

    @Test
    fun aDraggedTaskTakesItsSubtreeAlong() {
        assertEquals(4, subtreeEnd(rows, 2))
        assertEquals(listOf("lasagna", "mince", "curry"), withoutSubtree(rows, 2).take(3).map { it.id })
    }

    @Test
    fun inItsOwnGapATaskStaysWhereItWas() {
        // bechamel sits under mince, as lasagna's second subtask.
        assertEquals(0, startShift(rows, 2))
        assertEquals(InsertTarget.Task(null, "lasagna", 1, "mince", null, false), moveTarget(rows, 2, 2, startShift(rows, 2)))
        // butter is the first subtask of bechamel: one level under the row above.
        assertEquals(1, startShift(rows, 3))
        assertEquals(InsertTarget.Task(null, "bechamel", 2, null, null, true), moveTarget(rows, 3, 3, startShift(rows, 3)))
    }

    @Test
    fun movingRightMakesItASubtaskOfTheRowAbove() {
        assertEquals(InsertTarget.Task(null, "mince", 2, null, null, true), moveTarget(rows, 2, 2, 1))
        // Dragged below curry and right: a subtask of curry.
        assertEquals(InsertTarget.Task(null, "curry", 1, null, null, true), moveTarget(rows, 0, 1, 1))
        assertEquals(InsertTarget.Task(null, null, 0, "curry", null, false), moveTarget(rows, 0, 1, 0))
    }

    @Test
    fun aTaskCannotGoUnderItselfOrItsSubtasks() {
        val own = setOf("bechamel", "butter")
        val rest = withoutSubtree(rows, 2)
        for (b in 0..rest.size) for (shift in -3..3) {
            val t = moveTarget(rows, 2, b, shift) ?: continue
            assertTrue("boundary $b shift $shift put it under ${t.parentId}", t.parentId !in own)
        }
    }

    @Test
    fun aTaskCanMoveIntoASectionButNotBetweenSections() {
        // Without lasagna's tree: curry, [dairy], milk, + add, [frozen], [bakery], + add.
        assertEquals(InsertTarget.Task("dairy", null, 0, null, "milk", false), moveTarget(rows, 0, 2, 0))
        assertEquals(InsertTarget.Task("dairy", "milk", 1, null, null, true), moveTarget(rows, 0, 3, 1))
        assertEquals(null, moveTarget(rows, 0, 4, 0))
        assertEquals(null, moveTarget(rows, 0, 5, 0))
    }

    @Test
    fun aCardLandsBetweenTheCardsAroundTheGap() {
        val open = listOf("a", "b", "c")
        assertEquals(InsertTarget.Task("s", null, 0, null, "a", false), boardTarget(open, "x", 0, "s"))
        assertEquals(InsertTarget.Task("s", null, 0, "a", "b", false), boardTarget(open, "x", 1, "s"))
        // Among the completed cards, which are listed last: after the open ones.
        assertEquals(InsertTarget.Task("s", null, 0, "c", null, false), boardTarget(open, "x", 7, "s"))
        assertEquals(InsertTarget.Task(null, null, 0, null, null, false), boardTarget(emptyList(), "x", 0, null))
    }

    @Test
    fun aCardDroppedOnEitherSideOfItselfStaysPut() {
        val open = listOf("a", "b", "c")
        assertEquals(null, boardTarget(open, "b", 1, "s"))
        assertEquals(null, boardTarget(open, "b", 2, "s"))
        assertEquals(InsertTarget.Task("s", null, 0, null, "a", false), boardTarget(open, "b", 0, "s"))
        assertEquals(InsertTarget.Task("s", null, 0, "c", null, false), boardTarget(open, "b", 3, "s"))
    }

    // The same cases as the web app's order.test.ts.
    @Test
    fun aRowBetweenTwoWithTheSameOrderNumbersThemAfresh() {
        fun at(orders: List<Double>, i: Int) = placeOrders(orders.mapIndexed { n, o -> "abcdef"[n].toString() to o }, "x", i)
        assertEquals(mapOf("x" to 1.5), at(listOf(1.0, 2.0, 3.0), 1))
        assertEquals(mapOf("x" to 0.0), at(listOf(1.0, 2.0, 3.0), 0))
        assertEquals(mapOf("x" to 4.0), at(listOf(1.0, 2.0, 3.0), 3))
        assertEquals(mapOf("x" to 1.0), at(emptyList(), 0))
        assertEquals(mapOf("b" to 2.0, "x" to 3.0, "d" to 5.0), at(listOf(1.0, 4.0, 4.0, 9.0), 2))
        assertEquals(mapOf("x" to 2.0, "b" to 3.0), at(listOf(1.0, Math.nextUp(1.0)), 1))
    }

    @Test
    fun aMovedTaskGoesAfterItsNeighborOrTheOpenOnes() {
        val sibs = listOf(Sibling("a", 1.0, true), Sibling("done", 2.0, false), Sibling("b", 3.0, true), Sibling("old", 4.0, false))
        fun at(after: String?, before: String?) = dropIndex(InsertTarget.Task(null, null, 0, after, before, false), sibs)
        assertEquals(0, at(null, "a"))
        assertEquals(1, at("a", "b"))
        assertEquals(3, at("b", null))
        assertEquals(3, at("b", "old"))
        assertEquals(3, at(null, null))
        assertEquals(0, dropIndex(InsertTarget.Task(null, "p", 1, null, null, true), emptyList()))
    }
}
