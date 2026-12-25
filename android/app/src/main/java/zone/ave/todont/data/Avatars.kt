package zone.ave.todont.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.util.LruCache
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import zone.ave.todont.sync.Api
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream

/** Degrees to turn a photo clockwise so it stands upright; cameras often store it sideways and say so. */
internal fun exifTurn(stream: InputStream): Float = runCatching {
    when (ExifInterface(stream).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
        ExifInterface.ORIENTATION_ROTATE_90 -> 90f
        ExifInterface.ORIENTATION_ROTATE_180 -> 180f
        ExifInterface.ORIENTATION_ROTATE_270 -> 270f
        else -> 0f
    }
}.getOrDefault(0f)

/**
 * Account pictures, kept on disk and in memory under `<user>-<avatarAt>`.
 * avatarAt changes whenever the picture does, so an entry never goes stale
 * and is only ever replaced by a newer one.
 */
class Avatars(private val dir: File, private val api: Api) {
    private val memory = LruCache<String, ImageBitmap>(64)
    /** When a fetch last failed, so a list of rows does not ask again for each row while offline. */
    private val failedAt = HashMap<String, Long>()

    private fun key(userId: String, at: Long) = userId.replace(Regex("[^A-Za-z0-9_-]"), "_") + "-" + at

    fun cached(userId: String, at: Long): ImageBitmap? = memory.get(key(userId, at))

    suspend fun load(userId: String, at: Long): ImageBitmap? = withContext(Dispatchers.IO) {
        val k = key(userId, at)
        memory.get(k)?.let { return@withContext it }
        val file = File(dir, k)
        val bytes = if (file.exists()) file.readBytes() else {
            val failed = synchronized(failedAt) { failedAt[k] }
            if (failed != null && System.currentTimeMillis() - failed < RETRY_AFTER) return@withContext null
            try {
                api.avatar(userId, at).also { store(userId, k, it) }
            } catch (e: Exception) {
                synchronized(failedAt) { failedAt[k] = System.currentTimeMillis() }
                return@withContext null
            }
        }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()?.also { memory.put(k, it) }
    }

    /** Keep a picture that is already at hand (the one just uploaded), so it shows without a download. */
    suspend fun put(userId: String, at: Long, bytes: ByteArray) = withContext(Dispatchers.IO) { store(userId, key(userId, at), bytes) }

    private fun store(userId: String, k: String, bytes: ByteArray) {
        dir.mkdirs()
        // One picture per user: the older ones can never be asked for again.
        val prefix = k.substringBeforeLast('-') + "-"
        dir.listFiles()?.filter { it.name.startsWith(prefix) && it.name != k }?.forEach { it.delete() }
        File(dir, k).writeBytes(bytes)
    }

    fun clear() {
        memory.evictAll()
        synchronized(failedAt) { failedAt.clear() }
        dir.deleteRecursively()
    }

    companion object {
        private const val RETRY_AFTER = 60_000L
        private const val SIDE = 256
        const val MAX_BYTES = 256 * 1024

        /**
         * Read a picked image and make it a square JPEG of 256 px that fits the
         * server's 256 kB limit: cropped to the middle, turned upright.
         */
        suspend fun shrink(context: Context, uri: Uri): ByteArray? = withContext(Dispatchers.IO) {
            val cr = context.contentResolver
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            // Reading only the size returns no bitmap (null) by design; the size lands in `bounds`.
            (cr.openInputStream(uri) ?: return@withContext null).use { BitmapFactory.decodeStream(it, null, bounds) }
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@withContext null
            // Decode at a fraction of the size first: a camera photo is 50 MB as a bitmap.
            var sample = 1
            while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= SIDE) sample *= 2
            val raw = cr.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) }
                ?: return@withContext null
            val turn = runCatching { cr.openInputStream(uri)?.use { exifTurn(it) } }.getOrNull() ?: 0f
            val side = minOf(raw.width, raw.height)
            val m = Matrix().apply {
                postScale(SIDE.toFloat() / side, SIDE.toFloat() / side)
                if (turn != 0f) postRotate(turn)
            }
            val square = Bitmap.createBitmap(raw, (raw.width - side) / 2, (raw.height - side) / 2, side, side, m, true)
            var quality = 88
            var out: ByteArray
            do {
                out = ByteArrayOutputStream().also { square.compress(Bitmap.CompressFormat.JPEG, quality, it) }.toByteArray()
                quality -= 12
            } while (out.size > MAX_BYTES && quality > 30)
            out.takeIf { it.size <= MAX_BYTES }
        }
    }
}
