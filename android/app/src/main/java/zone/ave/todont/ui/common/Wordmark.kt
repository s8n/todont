package zone.ave.todont.ui.common

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import zone.ave.todont.ui.theme.LocalMotion
import zone.ave.todont.ui.theme.extra

/**
 * The name with a hand-drawn line through it, as on the web app's sign-in
 * screens: a list of things already dealt with. The line draws itself once.
 */
@Composable
fun Wordmark(modifier: Modifier = Modifier, size: TextUnit = 34.sp) {
    val accent = extra.accent
    val drawn = remember { Animatable(0f) }
    val motion = LocalMotion.current
    LaunchedEffect(Unit) { if (!motion) drawn.snapTo(1f) else drawn.animateTo(1f, tween(700, delayMillis = 150, easing = CubicBezierEasing(0.3f, 0.7f, 0.2f, 1f))) }
    Text(
        "todont",
        modifier = modifier.drawWithContent {
            drawContent()
            // The web's path, drawn in a 100 x 20 box that overhangs the word by 6% on each side.
            val w = size.toPx().let { this.size.width * 1.12f }
            val x0 = -this.size.width * 0.06f
            val sx = w / 100f
            val sy = this.size.height / 20f
            val full = Path().apply {
                moveTo(x0 + 2 * sx, 12 * sy)
                cubicTo(x0 + 20 * sx, 6 * sy, x0 + 38 * sx, 15 * sy, x0 + 58 * sx, 9 * sy)
                // "S 88 8, 98 11": the first control point mirrors the previous one.
                cubicTo(x0 + 78 * sx, 3 * sy, x0 + 88 * sx, 8 * sy, x0 + 98 * sx, 11 * sy)
            }
            val measure = PathMeasure().apply { setPath(full, false) }
            val part = Path()
            measure.getSegment(0f, measure.length * drawn.value, part, true)
            drawPath(part, accent, style = Stroke(width = 2.6.dp.toPx(), cap = StrokeCap.Round))
        },
        style = MaterialTheme.typography.displaySmall.copy(fontSize = size, lineHeight = 1.em, fontWeight = FontWeight(800), letterSpacing = (-0.03).em),
        color = MaterialTheme.colorScheme.onSurface,
    )
}
