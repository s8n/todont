package zone.ave.todont.logic

import org.junit.Assert.assertEquals
import org.junit.Test

class PastedLinesTest {
    @Test
    fun linesBecomeTasksWithoutTheirBullets() {
        assertEquals(listOf("milk", "eggs", "oat flakes"), pastedLines("", "- milk\n* eggs\r\n\n[ ] oat flakes\n"))
        assertEquals(listOf("milk", "eggs"), pastedLines("get  soon", "get milk\neggs soon"))
        assertEquals(listOf("milk"), pastedLines("", "milk\n"))
    }

    @Test
    fun enterAloneIsNoPaste() {
        assertEquals(emptyList<String>(), pastedLines("milk", "milk\n"))
        assertEquals(emptyList<String>(), pastedLines("milk", "mi\nlk"))
    }
}
