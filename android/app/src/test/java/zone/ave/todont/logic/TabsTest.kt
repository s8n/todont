package zone.ave.todont.logic

import org.junit.Assert.assertEquals
import org.junit.Test

/** The same cases as packages/shared/test/tabs.test.ts. */
class TabsTest {
    private val open = { id: String -> id.startsWith("p") }

    @Test
    fun defaultsUntilSomethingIsChosenAndCanBeEmptied() {
        assertEquals(listOf("inbox", "today", "upcoming"), bottomTabs(null, open))
        assertEquals(emptyList<String>(), bottomTabs(emptyList(), open))
    }

    @Test
    fun passesOverUnknownProjectsAndRepeatsAndStopsAtFour() {
        assertEquals(listOf("today", "p1"), bottomTabs(listOf("gone", "today", "p1", "p1"), open))
        assertEquals(listOf("p1", "p2", "p3", "p4"), bottomTabs(listOf("gone", "p1", "p2", "p3", "p4", "p5"), open))
    }

    @Test
    fun switchesTabsOnAndOffBuiltInOnesFirst() {
        assertEquals(listOf("inbox", "upcoming"), toggleTab(DEFAULT_TABS, "today", false))
        assertEquals(listOf("inbox", "upcoming", "p1"), toggleTab(listOf("upcoming", "p1"), "inbox", true))
        assertEquals(listOf("today", "p2", "p1"), toggleTab(listOf("today", "p2"), "p1", true))
        assertEquals(listOf("today", "p1", "p2", "p3"), toggleTab(listOf("today", "p1", "p2", "p3"), "inbox", true))
    }
}
