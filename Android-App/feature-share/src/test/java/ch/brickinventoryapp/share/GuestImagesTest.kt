package ch.brickinventoryapp.share

import android.graphics.Bitmap
import androidx.test.core.app.ApplicationProvider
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

/**
 * The share's image loader: an address the owner's composables built from the share's server goes to the
 * guest fetch as the server's own path, a foreign one as it is (the repository sends it through the proxy),
 * and nothing lands in a disk cache.
 *
 * Counter-checks (15.12.2026, each alone, then reverted):
 *   A  GuestFetcher.Factory without removePrefix(base) → red „a server address …“ (the full address asked)
 *   B  guestImageLoader without diskCache(null) → red: the same test (a disk cache configured)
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
}
