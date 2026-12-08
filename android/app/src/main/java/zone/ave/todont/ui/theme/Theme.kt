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
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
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

/** Colors the Material scheme has no slot for. */
@Immutable
data class TodontColors(
    val dark: Boolean,
    val raised: Color,
    /** Hairline between rows; fainter than the outline used under section headers. */
    val lineSoft: Color,
    val muted: Color,
    /** Lamp yellow as a fill, with [onAccent] on top. */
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

private val Accent = Color(0xFFF4C14F)
private val OnAccent = Color(0xFF2A2206)

private val DarkExtra = TodontColors(
    dark = true, raised = Color(0xFF2F2B3C), lineSoft = Color(0xFF2C2938), muted = Color(0xFF9D97AE), accent = Accent, onAccent = OnAccent,
    accentText = Accent, link = Color(0xFFA9B8FF), danger = Color(0xFFFF6B6B), done = Color(0xFF7FD1AE),
    p1 = Color(0xFFFF6B6B), p2 = Color(0xFFF59E42), p3 = Color(0xFF6EA8FE), p4 = Color(0xFF7D7890),
)

private val LightExtra = TodontColors(
    dark = false, raised = Color(0xFFEFECF6), lineSoft = Color(0xFFEBE8F2), muted = Color(0xFF6C6680), accent = Accent, onAccent = OnAccent,
    accentText = Color(0xFF7A5A00), link = Color(0xFF4353C9), danger = Color(0xFFC9302C), done = Color(0xFF2F8F68),
    p1 = Color(0xFFD63A3A), p2 = Color(0xFFC9720A), p3 = Color(0xFF2F6FD6), p4 = Color(0xFF9A95AA),
)

private val DarkScheme: ColorScheme = darkColorScheme(
    primary = Accent, onPrimary = OnAccent, primaryContainer = Accent, onPrimaryContainer = OnAccent,
    secondary = Accent, onSecondary = OnAccent, secondaryContainer = Color(0xFF3A3649), onSecondaryContainer = Color(0xFFECE9F2),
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

private val LightScheme: ColorScheme = lightColorScheme(
    primary = Color(0xFF7A5A00), onPrimary = Color(0xFFFFFFFF), primaryContainer = Accent, onPrimaryContainer = OnAccent,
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
    inverseSurface = Color(0xFF211E2B), inverseOnSurface = Color(0xFFF7F5FB), inversePrimary = Accent,
    scrim = Color(0xFF000000),
)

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

// The same sizes as the web app's phone layout: 15 for task text, 13.5 for
// secondary text, 12.5 for the line of dates and labels under a title.
private val Type = Typography(
    displayLarge = style(40.0, 48, 700), displayMedium = style(34.0, 42, 700), displaySmall = style(28.0, 36, 700),
    headlineLarge = style(26.0, 34, 700), headlineMedium = style(22.0, 30, 700), headlineSmall = style(20.0, 26, 700),
    titleLarge = style(20.0, 26, 700), titleMedium = style(15.0, 22, 700), titleSmall = style(15.0, 22, 700),
    bodyLarge = style(15.0, 22), bodyMedium = style(13.5, 19), bodySmall = style(12.5, 17),
    labelLarge = style(14.0, 20, 600), labelMedium = style(12.5, 16, 500), labelSmall = style(11.0, 16, 500),
)

private val Forms = Shapes(
    extraSmall = RoundedCornerShape(6.dp), small = RoundedCornerShape(8.dp), medium = RoundedCornerShape(12.dp),
    large = RoundedCornerShape(16.dp), extraLarge = RoundedCornerShape(20.dp),
)

/** `theme` is the synced setting: "system", "dark" or "light". */
@Composable
fun TodontTheme(theme: String = "system", content: @Composable () -> Unit) {
    val dark = when (theme) { "dark" -> true; "light" -> false; else -> isSystemInDarkTheme() }
    CompositionLocalProvider(LocalTodontColors provides if (dark) DarkExtra else LightExtra) {
        MaterialTheme(colorScheme = if (dark) DarkScheme else LightScheme, typography = Type, shapes = Forms, content = content)
    }
}

private val ProjectColors = mapOf(
    "berry" to Color(0xFFD1457B), "red" to Color(0xFFE5534B), "orange" to Color(0xFFE8863A), "yellow" to Color(0xFFD9A514),
    "olive" to Color(0xFF9AA23A), "green" to Color(0xFF4FAA55), "teal" to Color(0xFF2FA39A), "sky" to Color(0xFF3BA3D0),
    "blue" to Color(0xFF4D82F0), "grape" to Color(0xFF8A5CF0), "violet" to Color(0xFFC05AE6), "pink" to Color(0xFFE56AA9),
    "salmon" to Color(0xFFE08A7E), "charcoal" to Color(0xFF8B8898), "grey" to Color(0xFFA3A1AB), "taupe" to Color(0xFFA08A78),
)

fun projectColor(name: String?): Color = ProjectColors[name] ?: ProjectColors.getValue("charcoal")
