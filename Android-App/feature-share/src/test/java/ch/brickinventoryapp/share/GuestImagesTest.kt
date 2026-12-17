package ch.brickinventoryapp.share

import android.graphics.Bitmap
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.share.ui.GUEST_BITMAP_MAX
import ch.brickinventoryapp.share.ui.guestImageLoader
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.util.zip.CRC32
import java.util.zip.Deflater
import java.util.zip.DeflaterOutputStream

/**
 * The share's image loader: an address the owner's composables built from the share's server goes to the
 * guest fetch as the server's own path, a foreign one as it is (the repository sends it through the proxy),
 * and nothing lands in a disk cache.
 *
 * Counter-checks (15.12.2026, each alone, then reverted):
 *   A  GuestFetcher.Factory without removePrefix(base) → red „a server address …“ (the full address asked)
 *   B  guestImageLoader without diskCache(null) → red: the same test (a disk cache configured)
 *   C  guestImageLoader without maxBitmapSize(…) → red „a small file claiming a huge picture …“ (4096², Coil's
 *      own bound, instead of at most 2048)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GuestImagesTest {

    private val context = ApplicationProvider.getApplicationContext<android.content.Context>()

    private fun png(): ByteArray = ByteArrayOutputStream().also {
        Bitmap.createBitmap(4, 4, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it)
    }.toByteArray()

    @Test
    fun `a server address goes to the guest fetch as its path, a foreign one as it is, nothing to disk`() = runBlocking {
        val asked = mutableListOf<String>()
        val bytes = png()
        val loader = guestImageLoader(context, "https://brick.example/") {
            asked += it
            bytes
        }
        assertNull("a disk cache would keep the owner's pictures", loader.diskCache)
        val own = loader.execute(ImageRequest.Builder(context).data("https://brick.example/images/sets/1_thumb.jpg").build())
        val foreign = loader.execute(ImageRequest.Builder(context).data("https://cdn.example/x.png").build())
        assertTrue("$own", own is SuccessResult)
        assertTrue("$foreign", foreign is SuccessResult)
        assertEquals(listOf("/images/sets/1_thumb.jpg", "https://cdn.example/x.png"), asked)
    }

    /**
     * A valid PNG of [side]² black pixels, 1 bit grey: a few dozen kilobytes on the wire, 4·side² bytes as ARGB
     * once decoded in full.
     */
    private fun hugePng(side: Int): ByteArray {
        fun chunk(type: String, data: ByteArray): ByteArray {
            val name = type.toByteArray()
            val crc = CRC32().apply {
                update(name)
                update(data)
            }
            return ByteBuffer.allocate(12 + data.size).putInt(data.size).put(name).put(data).putInt(crc.value.toInt()).array()
        }
        val header = ByteBuffer.allocate(13).putInt(side).putInt(side).put(byteArrayOf(1, 0, 0, 0, 0)).array()
        val row = ByteArray(1 + (side + 7) / 8)
        val pixels = ByteArrayOutputStream().also { out ->
            DeflaterOutputStream(out, Deflater(Deflater.BEST_COMPRESSION)).use { z -> repeat(side) { z.write(row) } }
        }.toByteArray()
        val signature = byteArrayOf(0x89.toByte(), 'P'.code.toByte(), 'N'.code.toByte(), 'G'.code.toByte(), 13, 10, 26, 10)
        return signature + chunk("IHDR", header) + chunk("IDAT", pixels) + chunk("IEND", ByteArray(0))
    }

    @Test
    fun `a small file claiming a huge picture decodes no larger than the bound`() = runBlocking {
        val bomb = hugePng(20_000)
        assertTrue("${bomb.size} bytes", bomb.size < 512 * 1024)
        val loader = guestImageLoader(context, "https://brick.example/") { bomb }
        // No size in the request: the largest a composable could ask for (the zoomed picture).
        val r = loader.execute(ImageRequest.Builder(context).data("https://brick.example/images/sets/1.png").build())
        assertTrue("$r", r is SuccessResult)
        val image = (r as SuccessResult).image
        assertTrue("${image.width}×${image.height}", image.width in 1..GUEST_BITMAP_MAX && image.height in 1..GUEST_BITMAP_MAX)
    }
}
