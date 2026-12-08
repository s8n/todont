package zone.ave.todont.ui.common

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import zone.ave.todont.logic.hexColor
import zone.ave.todont.logic.parseHexColor

/** Hues around the circle, for the hue slider and the custom swatch's rainbow. */
internal val HUES = (0..6).map { Color.hsv(it * 60f % 360f, 1f, 1f) }

/**
 * Pick any color: a saturation and brightness square, a hue slider, a preview
 * and a hex field, all kept in step. `initial` is a `#rrggbb` string or null.
 */
@Composable
fun CustomColorDialog(initial: String?, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    val start = remember {
        FloatArray(3).also { android.graphics.Color.colorToHSV(parseHexColor(initial) ?: 0x4D82F0, it) }
    }
    var hue by remember { mutableFloatStateOf(start[0]) }
    var sat by remember { mutableFloatStateOf(start[1]) }
    var value by remember { mutableFloatStateOf(start[2]) }
    fun rgb() = android.graphics.Color.HSVToColor(floatArrayOf(hue, sat, value))
    var text by remember { mutableStateOf(hexColor(rgb())) }
    // Moving a slider rewrites the field; typing a valid hex moves the sliders.
    fun fromSliders() { text = hexColor(rgb()) }
    // A typed hex is taken as is, not as it comes back from HSV.
    fun chosen() = parseHexColor(text) ?: rgb()
    val color = Color(0xFF000000 or (chosen().toLong() and 0xFFFFFF))
    val shape = RoundedCornerShape(10.dp)
    // Small bitmaps, scaled up smoothly, rather than gradient shaders: the square is a gradient in two directions.
    val strip = remember { bitmap(360, 1) { x, _ -> android.graphics.Color.HSVToColor(floatArrayOf(x.toFloat(), 1f, 1f)) } }
    val square = remember(hue) { bitmap(32, 32) { x, y -> android.graphics.Color.HSVToColor(floatArrayOf(hue, x / 31f, 1f - y / 31f)) } }

    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = { TextButton({ onPick(hexColor(chosen())); onDismiss() }) { Text("Use color") } },
        dismissButton = { TextButton(onDismiss) { Text("Cancel") } },
        title = { Text("Custom color") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                val ring = MaterialTheme.colorScheme.onSurface
                Box(
                    Modifier.fillMaxWidth().height(150.dp).clip(shape)
                        .drawBehind { stretch(square) }
                        .semantics { contentDescription = "Saturation and brightness" }
                        .pointerInput(Unit) {
                            fun at(p: Offset) {
                                sat = (p.x / size.width).coerceIn(0f, 1f)
                                value = 1f - (p.y / size.height).coerceIn(0f, 1f)
                                fromSliders()
                            }
                            detectTapGestures { at(it) }
                        }
                        .pointerInput(Unit) {
                            fun at(p: Offset) {
                                sat = (p.x / size.width).coerceIn(0f, 1f)
                                value = 1f - (p.y / size.height).coerceIn(0f, 1f)
                                fromSliders()
                            }
                            detectDragGestures(onDragStart = { at(it) }) { change, _ -> at(change.position) }
                        }
                        .drawWithContent {
                            drawContent()
                            val c = Offset(sat * size.width, (1f - value) * size.height)
                            drawCircle(Color.White, 9.dp.toPx(), c, style = Stroke(2.5.dp.toPx()))
                            drawCircle(Color.Black.copy(alpha = 0.35f), 10.5.dp.toPx(), c, style = Stroke(1.dp.toPx()))
                        },
                )
                Box(
                    Modifier.fillMaxWidth().height(28.dp).clip(RoundedCornerShape(14.dp))
                        .drawBehind { stretch(strip) }
                        .semantics { contentDescription = "Hue" }
                        .pointerInput(Unit) {
                            // The thumb's middle travels between the two rounded ends.
                            fun at(x: Float) { val r = size.height / 2f; hue = ((x - r) / (size.width - 2 * r)).coerceIn(0f, 1f) * 359.9f; fromSliders() }
                            detectTapGestures { at(it.x) }
                        }
                        .pointerInput(Unit) {
                            fun at(x: Float) { val r = size.height / 2f; hue = ((x - r) / (size.width - 2 * r)).coerceIn(0f, 1f) * 359.9f; fromSliders() }
                            detectDragGestures(onDragStart = { at(it.x) }) { change, _ -> at(change.position.x) }
                        }
                        .drawWithContent {
                            drawContent()
                            val r = size.height / 2
                            val x = r + (size.width - 2 * r) * hue / 360f
                            drawCircle(Color.hsv(hue, 1f, 1f), r - 3.dp.toPx(), Offset(x, r))
                            drawCircle(Color.White, r - 3.dp.toPx(), Offset(x, r), style = Stroke(2.5.dp.toPx()))
                        },
                )
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Box(Modifier.size(48.dp).clip(shape).background(color).border(1.dp, ring.copy(alpha = 0.15f), shape).semantics { contentDescription = "Preview" })
                    OutlinedTextField(
                        text,
                        { t ->
                            text = t
                            parseHexColor(t)?.let { v ->
                                val hsv = FloatArray(3).also { android.graphics.Color.colorToHSV(v, it) }
                                hue = hsv[0]; sat = hsv[1]; value = hsv[2]
                            }
                        },
                        label = { Text("Hex") },
                        singleLine = true,
                        isError = parseHexColor(text) == null,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false),
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        },
    )
}

private fun bitmap(w: Int, h: Int, color: (Int, Int) -> Int): ImageBitmap {
    val px = IntArray(w * h) { color(it % w, it / w) }
    return android.graphics.Bitmap.createBitmap(px, w, h, android.graphics.Bitmap.Config.ARGB_8888).asImageBitmap()
}

private fun DrawScope.stretch(image: ImageBitmap) =
    drawImage(image, dstSize = IntSize(size.width.toInt(), size.height.toInt()), filterQuality = FilterQuality.Low)
