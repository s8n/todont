package zone.ave.todont.ui.common

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import zone.ave.todont.App
import zone.ave.todont.data.User
import zone.ave.todont.ui.theme.Atkinson
import zone.ave.todont.ui.theme.extra

/**
 * An account's picture in a circle. Until it has loaded, and for accounts
 * without one, the first letter of the name stands in.
 */
@Composable
fun Avatar(user: User?, modifier: Modifier = Modifier, size: Dp = 32.dp) {
    val avatars = App.of(LocalContext.current).avatars
    val id = user?.id
    val at = user?.avatarAt
    var image by remember(id, at) { mutableStateOf(if (id != null && at != null) avatars.cached(id, at) else null) }
    LaunchedEffect(id, at) { if (id != null && at != null && image == null) image = avatars.load(id, at) }
    Box(modifier.size(size).clip(CircleShape).background(extra.raised), contentAlignment = Alignment.Center) {
        val shown = image
        if (shown != null) {
            Image(shown, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        } else {
            Text(
                (user?.name ?: "?").take(1).uppercase(),
                style = TextStyle(fontFamily = Atkinson, fontWeight = FontWeight(700), fontSize = (size.value * 0.46f).sp, lineHeight = (size.value * 0.5f).sp),
                color = MaterialTheme.colorScheme.onSurface,
            )
        }
    }
}
