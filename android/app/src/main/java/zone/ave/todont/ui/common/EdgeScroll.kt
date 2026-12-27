package zone.ave.todont.ui.common

import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp

/**
 * How far a list scrolls each frame while something is dragged near its top or
 * bottom. The speed is per second, so it is the same on every screen however
 * often that draws. Make a new one for each drag.
 */
class EdgeScroll(density: Density) {
    private val edge = with(density) { 64.dp.toPx() }
    private val fastest = with(density) { 900.dp.toPx() }

    // An edge only scrolls once the finger has been away from it during this drag, so picking up a
    // row near the top or bottom doesn't start the list moving under it.
    private var upArmed = false
    private var downArmed = false
    private var last = 0L

    /**
     * The pixels to scroll by at frame time `now` (nanoseconds), slow at the zone's inner edge and
     * quickening toward the list's. `y` is the finger in a list `height` tall, and `low` the lower
     * edge of what hangs from it, which is what meets the bottom going down.
     */
    fun step(now: Long, y: Float, low: Float, height: Float): Float {
        val seconds = if (last == 0L) 0f else (now - last).coerceAtMost(50_000_000L) / 1e9f
        last = now
        if (y >= edge) upArmed = true
        if (low <= height - edge) downArmed = true
        val f = when {
            upArmed && y < edge -> -(1 - y.coerceAtLeast(0f) / edge)
            downArmed && low > height - edge -> ((low - (height - edge)) / edge).coerceAtMost(1f)
            else -> return 0f
        }
        return fastest * f * kotlin.math.abs(f) * seconds
    }
}
