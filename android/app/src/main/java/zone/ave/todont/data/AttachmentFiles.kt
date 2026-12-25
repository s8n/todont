package zone.ave.todont.data

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.util.LruCache
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import zone.ave.todont.sync.Api
import java.io.File

/**
 * Files attached to comments, downloaded once into the cache directory. An
 * uploaded file never changes, so a copy is good for as long as it is kept.
 */
class AttachmentFiles(private val dir: File, private val api: Api) {
    /** Decoded previews, limited by the memory they take. */
    private val previews = object : LruCache<String, ImageBitmap>(24 * 1024) {
        override fun sizeOf(key: String, value: ImageBitmap): Int = value.asAndroidBitmap().byteCount / 1024 + 1
    }
    private val lock = Mutex()

    /** The local copy, downloaded first if there is none. Throws when that fails. */
    suspend fun file(a: Attachment): File = withContext(Dispatchers.IO) {
        lock.withLock {
            // A folder per upload: two files may share a name. The name itself is what other apps show.
            val folder = File(dir, a.key.substringBeforeLast('/').replace(Regex("[^A-Za-z0-9_-]"), "_"))
            val file = File(folder, a.name.replace(Regex("[^\\w.\\- ]"), "_").trim('.').ifBlank { "file" })
            if (!file.exists()) {
                folder.mkdirs()
                // Under another name until it is whole, so a broken download is never taken for the file.
                val part = File(folder, ".part")
                try {
                    api.download(a.key, part)
                    if (!part.renameTo(file)) throw java.io.IOException("The file could not be saved")
                } finally {
                    part.delete()
                }
                trim(folder)
            }
            folder.setLastModified(System.currentTimeMillis())
            file
        }
    }

    fun cachedPreview(a: Attachment): ImageBitmap? = previews.get(a.key)

    /** The picture at about screen size, or null if it can't be fetched or isn't one this phone can draw. */
    suspend fun preview(a: Attachment): ImageBitmap? {
        previews.get(a.key)?.let { return it }
        return try {
            val file = file(a)
            withContext(Dispatchers.IO) { decode(file) }?.asImageBitmap()?.also { previews.put(a.key, it) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            null
        }
    }

    private fun decode(file: File): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= SIDE) sample *= 2
        val raw = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
        val turn = file.inputStream().use { exifTurn(it) }
        return if (turn == 0f) raw else Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, Matrix().apply { postRotate(turn) }, true)
    }

    /** Drop the copies not used for longest once they take too much room; never the one just fetched. */
    private fun trim(keep: File) {
        val folders = dir.listFiles().orEmpty().sortedByDescending { it.lastModified() }
        var total = 0L
        for (f in folders) {
            total += f.walkTopDown().filter { it.isFile }.sumOf { it.length() }
            if (total > MAX_TOTAL && f != keep) f.deleteRecursively()
        }
    }

    fun clear() {
        previews.evictAll()
        dir.deleteRecursively()
    }

    private companion object {
        const val SIDE = 1200
        const val MAX_TOTAL = 150L * 1024 * 1024
    }
}
