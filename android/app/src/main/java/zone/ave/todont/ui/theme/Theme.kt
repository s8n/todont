package zone.ave.todont.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import zone.ave.todont.R
import zone.ave.todont.data.ACCENTS

/** Colors the Material scheme has no slot for. */
@Immutable
data class TodontColors(
    val dark: Boolean,
    val raised: Color,
    /** Hairline between rows; fainter than the outline used under section headers. */
    val lineSoft: Color,
    val muted: Color,
    /** The account's accent as a fill, with [onAccent] on top. */
    val accent: Color,
    val onAccent: Color,
    /** The accent where it is used as text or an icon on the background. */
    val accentText: Color,
    val link: Color,
    val danger: Color,
    val done: Color,
    val p1: Color,
    val p2: Color,
    val p3: Color,
    val p4: Color,
) {
    fun priority(p: Int): Color = when (p) { 1 -> p1; 2 -> p2; 3 -> p3; else -> p4 }
}

private val Lamp = Color(0xFFF4C14F)
private val OnAccentDark = Color(0xFF211E2B)

private val DarkExtra = TodontColors(
    dark = true, raised = Color(0xFF2F2B3C), lineSoft = Color(0xFF2C2938), muted = Color(0xFF9D97AE), accent = Lamp, onAccent = OnAccentDark,
    accentText = Lamp, link = Color(0xFFA9B8FF), danger = Color(0xFFFF6B6B), done = Color(0xFF7FD1AE),
    p1 = Color(0xFFFF6B6B), p2 = Color(0xFFF59E42), p3 = Color(0xFF6EA8FE), p4 = Color(0xFF7D7890),
)

// True black behind everything; surfaces are just far enough off it to read as surfaces.
private val AmoledExtra = DarkExtra.copy(raised = Color(0xFF1D1C22), lineSoft = Color(0xFF1B1A20), muted = Color(0xFFA29DB2), p4 = Color(0xFF858096))

private val LightExtra = TodontColors(
    dark = false, raised = Color(0xFFEFECF6), lineSoft = Color(0xFFEBE8F2), muted = Color(0xFF6C6680), accent = Lamp, onAccent = OnAccentDark,
    accentText = Color(0xFF7A5A00), link = Color(0xFF4353C9), danger = Color(0xFFC9302C), done = Color(0xFF2F8F68),
    p1 = Color(0xFFD63A3A), p2 = Color(0xFFC9720A), p3 = Color(0xFF2F6FD6), p4 = Color(0xFF9A95AA),
)

private val DarkScheme: ColorScheme = darkColorScheme(
    primary = Lamp, onPrimary = OnAccentDark, primaryContainer = Lamp, onPrimaryContainer = OnAccentDark,
    secondary = Lamp, onSecondary = OnAccentDark, secondaryContainer = Color(0xFF3A3649), onSecondaryContainer = Color(0xFFECE9F2),
    tertiary = Color(0xFF7FD1AE), onTertiary = Color(0xFF0E2A20),
    background = Color(0xFF1C1A24), onBackground = Color(0xFFECE9F2),
    surface = Color(0xFF1C1A24), onSurface = Color(0xFFECE9F2),
    surfaceVariant = Color(0xFF2F2B3C), onSurfaceVariant = Color(0xFF9D97AE),
    surfaceContainerLowest = Color(0xFF1C1A24), surfaceContainerLow = Color(0xFF25222F), surfaceContainer = Color(0xFF25222F),
    surfaceContainerHigh = Color(0xFF2F2B3C), surfaceContainerHighest = Color(0xFF2F2B3C),
    surfaceTint = Color.Transparent,
    outline = Color(0xFF3A3649), outlineVariant = Color(0xFF3A3649),
    error = Color(0xFFFF6B6B), onError = Color(0xFF2A0707),
    inverseSurface = Color(0xFFECE9F2), inverseOnSurface = Color(0xFF211E2B), inversePrimary = Color(0xFF7A5A00),
    scrim = Color(0xFF000000),
)

private val AmoledScheme: ColorScheme = DarkScheme.copy(
    secondaryContainer = Color(0xFF26252C),
    background = Color.Black, surface = Color.Black,
    surfaceVariant = Color(0xFF1D1C22), onSurfaceVariant = Color(0xFFA29DB2),
    surfaceContainerLowest = Color.Black, surfaceContainerLow = Color(0xFF121116), surfaceContainer = Color(0xFF121116),
    surfaceContainerHigh = Color(0xFF1D1C22), surfaceContainerHighest = Color(0xFF1D1C22),
    outline = Color(0xFF2B2A32), outlineVariant = Color(0xFF2B2A32),
)

private val LightScheme: ColorScheme = lightColorScheme(
    primary = Color(0xFF7A5A00), onPrimary = Color(0xFFFFFFFF), primaryContainer = Lamp, onPrimaryContainer = OnAccentDark,
    secondary = Color(0xFF7A5A00), onSecondary = Color(0xFFFFFFFF), secondaryContainer = Color(0xFFEFECF6), onSecondaryContainer = Color(0xFF211E2B),
    tertiary = Color(0xFF2E8B67), onTertiary = Color(0xFFFFFFFF),
    background = Color(0xFFF7F5FB), onBackground = Color(0xFF211E2B),
    surface = Color(0xFFF7F5FB), onSurface = Color(0xFF211E2B),
    surfaceVariant = Color(0xFFEFECF6), onSurfaceVariant = Color(0xFF6C6680),
    surfaceContainerLowest = Color(0xFFFFFFFF), surfaceContainerLow = Color(0xFFFFFFFF), surfaceContainer = Color(0xFFFFFFFF),
    surfaceContainerHigh = Color(0xFFEFECF6), surfaceContainerHighest = Color(0xFFEFECF6),
    surfaceTint = Color.Transparent,
    outline = Color(0xFFDEDAE8), outlineVariant = Color(0xFFDEDAE8),
    error = Color(0xFFC93A3A), onError = Color(0xFFFFFFFF),
    inverseSurface = Color(0xFF211E2B), inverseOnSurface = Color(0xFFF7F5FB), inversePrimary = Lamp,
    scrim = Color(0xFF000000),
)

/** The dark or black theme's surfaces in the accent's hue, as `darkPalette` in model.ts computes them. */
data class DarkPalette(val bg: Color, val surface: Color, val raised: Color, val line: Color, val lineSoft: Color, val muted: Color, val p4: Color)

fun darkPalette(accent: Color, black: Boolean = false): DarkPalette {
    // Work from the 8-bit value, as the web does from the hex string, so both give the same colors.
    val argb = accent.toArgb()
    val r = ((argb shr 16) and 255) / 255.0
    val g = ((argb shr 8) and 255) / 255.0
    val b = (argb and 255) / 255.0
    val max = maxOf(r, g, b)
    val min = minOf(r, g, b)
    val l = (max + min) / 2
    val d = max - min
    val sat = if (d == 0.0) 0.0 else d / (1 - kotlin.math.abs(2 * l - 1))
    var h = 0.0
    if (d != 0.0) h = when (max) { r -> ((g - b) / d) % 6; g -> (b - r) / d + 2; else -> (r - g) / d + 4 }
    h = (h * 60 + 360) % 360
    val tint = minOf(sat, 1.0) * 0.2
    fun hsl(sa: Double, light: Double): Color {
        val c = (1 - kotlin.math.abs(2 * light - 1)) * sa
        val x = c * (1 - kotlin.math.abs((h / 60) % 2 - 1))
        val m = light - c / 2
        val (r1, g1, b1) = when {
            h < 60 -> Triple(c, x, 0.0); h < 120 -> Triple(x, c, 0.0); h < 180 -> Triple(0.0, c, x)
            h < 240 -> Triple(0.0, x, c); h < 300 -> Triple(x, 0.0, c); else -> Triple(c, 0.0, x)
        }
        fun ch(v: Double) = Math.round((v + m) * 255).toInt()
        return Color(ch(r1), ch(g1), ch(b1))
    }
    val t = if (black) tint * 0.8 else tint
    val ls = if (black) listOf(0.0, 0.05, 0.105, 0.17, 0.095) else listOf(0.12, 0.158, 0.198, 0.25, 0.19)
    return DarkPalette(hsl(t, ls[0]), hsl(t, ls[1]), hsl(t, ls[2]), hsl(t, ls[3]), hsl(t, ls[4]), hsl(tint * 0.7, 0.64), hsl(tint * 0.6, 0.52))
}

/** The fill of an accent by its synced name; an unknown name is the default. */
fun accentColor(name: String?): Color = Color(0xFF000000 or (ACCENTS[name] ?: ACCENTS.getValue("lamp")).toLong())

/** Dark ink or white, whichever reads better on a fill (model.ts onColor). */
fun onColor(fill: Color): Color {
    // Whichever of the dark ink and white contrasts more (WCAG 2), as the web does.
    val l = fill.luminance()
    val ink = OnAccentDark.luminance()
    return if ((l + 0.05f) / (ink + 0.05f) >= 1.05f / (l + 0.05f)) OnAccentDark else Color.White
}

private fun contrast(a: Color, b: Color): Float {
    val la = a.luminance() + 0.05f
    val lb = b.luminance() + 0.05f
    return if (la > lb) la / lb else lb / la
}

/** The accent as text on a light page: darkened until it reads (4.5:1), keeping its hue. */
private fun accentInk(fill: Color, page: Color): Color {
    var c = fill
    var i = 0
    while (contrast(c, page) < 4.5f && i++ < 40) c = lerp(c, Color.Black, 0.06f)
    return c
}

val LocalTodontColors = staticCompositionLocalOf { DarkExtra }

val extra: TodontColors
    @Composable get() = LocalTodontColors.current

@OptIn(ExperimentalTextApi::class)
private fun face(weight: Int, italic: Boolean = false) = Font(
    resId = if (italic) R.font.atkinson_next_italic else R.font.atkinson_next,
    weight = FontWeight(weight),
    style = if (italic) FontStyle.Italic else FontStyle.Normal,
    variationSettings = FontVariation.Settings(FontVariation.weight(weight)),
)

/** Atkinson Hyperlegible Next, bundled as a variable font (SIL OFL). */
val Atkinson = FontFamily(face(400), face(500), face(600), face(700), face(800), face(400, true), face(600, true), face(700, true))

private fun style(size: Double, line: Int, weight: Int = 400) =
    TextStyle(fontFamily = Atkinson, fontSize = size.sp, lineHeight = line.sp, fontWeight = FontWeight(weight))

// Two steps up from the web app's phone layout, which reads small on a phone
// held at arm's length: 17.5 for task text, 16 for secondary text, 14.5 for
// the line of dates and labels under a title.
private val Type = Typography(
    displayLarge = style(42.0, 50, 700), displayMedium = style(36.0, 44, 700), displaySmall = style(30.0, 38, 700),
    headlineLarge = style(28.0, 36, 700), headlineMedium = style(24.0, 32, 700), headlineSmall = style(22.0, 29, 700),
    titleLarge = style(22.5, 30, 700), titleMedium = style(17.5, 25, 700), titleSmall = style(17.0, 24, 700),
    bodyLarge = style(17.5, 25), bodyMedium = style(16.0, 22), bodySmall = style(14.5, 20),
    labelLarge = style(16.0, 22, 600), labelMedium = style(14.5, 19, 500), labelSmall = style(13.0, 17, 500),
)

private val Forms = Shapes(
    extraSmall = RoundedCornerShape(6.dp), small = RoundedCornerShape(8.dp), medium = RoundedCornerShape(12.dp),
    large = RoundedCornerShape(16.dp), extraLarge = RoundedCornerShape(20.dp),
)

/** False when the user has switched off motion that is only for show (the synced `animations` setting). */
val LocalMotion = staticCompositionLocalOf { true }

/** Whether the synced `theme` setting ("system", "dark", "light", "amoled") means a dark page right now. */
@Composable
fun isDarkTheme(theme: String): Boolean = when (theme) { "dark", "amoled" -> true; "light" -> false; else -> isSystemInDarkTheme() }

/** `theme` and `accent` are the synced settings: the look, and a name from ACCENTS. */
@Composable
fun TodontTheme(theme: String = "system", accent: String = "lamp", animations: Boolean = true, content: @Composable () -> Unit) {
    val dark = isDarkTheme(theme)
    val (colors, scheme) = remember(theme, dark, accent) {
        val baseExtra = if (theme == "amoled") AmoledExtra else if (dark) DarkExtra else LightExtra
        val baseScheme = if (theme == "amoled") AmoledScheme else if (dark) DarkScheme else LightScheme
        val fill = accentColor(accent)
        val on = onColor(fill)
        // On a light page the fill itself is too pale to read as text; the default keeps the web's hand-picked ink.
        val ink = if (dark) fill else if (fill == Lamp) LightExtra.accentText else accentInk(fill, baseScheme.background)
        // Dark surfaces take the accent's hue; the light theme keeps its own.
        val pal = if (dark) darkPalette(fill, black = theme == "amoled") else null
        val muted = pal?.let { darkPalette(fill).muted }
        val extraColors = baseExtra.copy(accent = fill, onAccent = on, accentText = ink).let { e ->
            if (pal == null) e else e.copy(raised = pal.raised, lineSoft = pal.lineSoft, muted = muted!!, p4 = darkPalette(fill).p4)
        }
        val schemeColors = baseScheme.copy(
            primary = ink, onPrimary = if (dark) on else Color.White, primaryContainer = fill, onPrimaryContainer = on,
            secondary = ink, onSecondary = if (dark) on else Color.White, inversePrimary = if (dark) accentInk(fill, LightScheme.background) else fill,
        ).let { c ->
            if (pal == null) c else c.copy(
                background = pal.bg, surface = pal.bg, surfaceContainerLowest = pal.bg,
                surfaceContainerLow = pal.surface, surfaceContainer = pal.surface,
                surfaceVariant = pal.raised, surfaceContainerHigh = pal.raised, surfaceContainerHighest = pal.raised,
                secondaryContainer = pal.line, onSurfaceVariant = muted!!, outline = pal.line, outlineVariant = pal.line,
            )
        }
        extraColors to schemeColors
    }
    CompositionLocalProvider(LocalTodontColors provides colors, LocalMotion provides animations) {
        MaterialTheme(colorScheme = scheme, typography = Type, shapes = Forms, content = content)
    }
}

private val ProjectColors = mapOf(
    "berry" to Color(0xFFD1457B), "red" to Color(0xFFE5534B), "orange" to Color(0xFFE8863A), "yellow" to Color(0xFFD9A514),
    "olive" to Color(0xFF9AA23A), "green" to Color(0xFF4FAA55), "teal" to Color(0xFF2FA39A), "sky" to Color(0xFF3BA3D0),
    "blue" to Color(0xFF4D82F0), "grape" to Color(0xFF8A5CF0), "violet" to Color(0xFFC05AE6), "pink" to Color(0xFFE56AA9),
    "salmon" to Color(0xFFE08A7E), "charcoal" to Color(0xFF8B8898), "grey" to Color(0xFFA3A1AB), "taupe" to Color(0xFFA08A78),
)

/** A named color from the fixed list, or a custom one stored as `#rrggbb`. */
fun projectColor(name: String?): Color =
    ProjectColors[name] ?: zone.ave.todont.logic.parseHexColor(name)?.let { Color(0xFF000000 or it.toLong()) } ?: ProjectColors.getValue("charcoal")
