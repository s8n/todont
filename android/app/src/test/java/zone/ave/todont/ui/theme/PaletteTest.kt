package zone.ave.todont.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import org.junit.Assert.assertEquals
import org.junit.Test

/** The same expectations as packages/shared/test/colors.test.ts, so both apps tint alike. */
class PaletteTest {
    private fun hex(c: Color) = "#%06x".format(c.toArgb() and 0xFFFFFF)

    @Test fun grapeGivesTheOriginalSurfaces() {
        val p = darkPalette(accentColor("grape"))
        assertEquals(listOf("#1c1924", "#25212f", "#2e2a3b", "#3a354b", "#2c2839", "#9e98ae", "#7e7891"), listOf(p.bg, p.surface, p.raised, p.line, p.lineSoft, p.muted, p.p4).map(::hex))
    }

    @Test fun tintsWithTheAccentAndStaysNeutralForGrey() {
        assertEquals("#1c211c", hex(darkPalette(accentColor("green")).bg))
        assertEquals("#1e1e1f", hex(darkPalette(accentColor("grey")).bg))
    }

    @Test fun blackStaysBlack() {
        val p = darkPalette(accentColor("grape"), black = true)
        assertEquals(listOf("#000000", "#0c0b0f", "#19171e"), listOf(p.bg, p.surface, p.raised).map(::hex))
    }
}
