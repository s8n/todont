package zone.ave.todont.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ColorsTest {
    @Test
    fun readsHex() {
        assertEquals(0x3a8fd9, parseHexColor("#3a8fd9"))
        assertEquals(0x3a8fd9, parseHexColor("3A8FD9"))
        assertEquals(0xffaa00, parseHexColor("#fa0"))
    }

    @Test
    fun namesAndJunkAreNotHex() {
        assertNull(parseHexColor("blue"))
        assertNull(parseHexColor("#12345"))
        assertNull(parseHexColor(null))
    }

    @Test
    fun writesLowerCaseWithLeadingZeros() {
        assertEquals("#00a0ff", hexColor(0x00A0FF))
        assertEquals("#3a8fd9", hexColor(0xFF3A8FD9.toInt()))
    }
}
