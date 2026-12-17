package ch.brickinventoryapp.ui.components

import android.content.Context
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.unit.dp
import androidx.core.graphics.createBitmap
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import coil3.ImageLoader
import coil3.asImage
import coil3.compose.AsyncImagePainter
import coil3.decode.DataSource
import coil3.intercept.Interceptor
import coil3.network.HttpException
import coil3.network.NetworkHeaders
import coil3.network.NetworkResponse
import coil3.request.ErrorResult
import coil3.request.SuccessResult
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * A throttled image (the proxy's 429 with Retry-After) is asked for again once the wait is over, and the
 * caller never sees the error: it would fall back to the full resolution, which the same budget refuses.
 * Any other error still reaches the caller at once.
 *
 * Counter-checks (run here, :core-ui:testDebugUnitTest):
 *   onState forwarded without the throttledFor() branch → red „a 429 …“ (one request instead of two)
 *   throttledFor() waiting on every HTTP error (404 included) → red „a 404 …“ (two requests instead of one)
 *   `if (once) retried = true` removed → red „retryAfterError …“ (a third request, the error never arrives)
 *   `retryAfterError &&` removed from `once` → red „a 404 …“ (two requests instead of one)
 */
@RunWith(RobolectricTestRunner::class)
class ProductImageThrottleTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val asked = mutableListOf<String>()
    private val states = mutableListOf<AsyncImagePainter.State>()

    /** Answers the first [refusals] requests with [code], every later one with an image. */
    private fun loader(code: Int, refusals: Int, retryAfter: String? = null): ImageLoader =
        ImageLoader.Builder(ctx).components {
            add(
                Interceptor { chain ->
                    asked += chain.request.data.toString()
                    if (asked.size <= refusals) {
                        val headers = NetworkHeaders.Builder().apply { if (retryAfter != null) set("Retry-After", retryAfter) }.build()
                        ErrorResult(null, chain.request, HttpException(NetworkResponse(code = code, headers = headers)))
                    } else {
                        SuccessResult(createBitmap(4, 4).asImage(), chain.request, DataSource.NETWORK)
                    }
                }
            )
        }.coroutineContext(Dispatchers.Main.immediate).interceptorCoroutineContext(Dispatchers.Main.immediate).build()

    private fun show(images: ImageLoader, retryAfterError: Boolean = false) {
        compose.mainClock.autoAdvance = false
        compose.setContent {
            BrickInventoryManagerTheme {
                ProductImage(
                    "https://server/api/v2/img-proxy?thumb=1",
                    images,
                    null,
                    Modifier.size(120.dp),
                    onState = { states += it },
                    retryAfterError = retryAfterError,
                )
            }
        }
        compose.mainClock.advanceTimeByFrame()
        compose.waitForIdle()
    }

    private fun placeholders() = compose.onAllNodesWithTag(IMAGE_FALLBACK).fetchSemanticsNodes().size

    @Test
    fun `a 429 is asked for again after Retry-After, and the caller sees no error`() {
        show(loader(429, refusals = 1, retryAfter = "30"))
        assertEquals(1, asked.size)

        compose.mainClock.advanceTimeBy(29_000)
        compose.waitForIdle()
        assertEquals("asked again before the server's wait was over", 1, asked.size)

        compose.mainClock.advanceTimeBy(2_000)
        compose.waitForIdle()
        assertEquals(2, asked.size)
        assertEquals(0, placeholders())
        assertTrue("the throttle reached the caller: $states", states.none { it is AsyncImagePainter.State.Error })
    }

    @Test
    fun `a 404 reaches the caller at once and is not asked for again`() {
        show(loader(404, refusals = 1))
        compose.mainClock.advanceTimeBy(60_000)
        compose.waitForIdle()

        assertEquals(1, asked.size)
        assertEquals(1, placeholders())
        assertTrue(states.any { it is AsyncImagePainter.State.Error })
    }

    @Test
    fun `retryAfterError asks once more after a second before the caller sees the error`() {
        show(loader(404, refusals = 2), retryAfterError = true)
        assertEquals(1, asked.size)
        assertTrue("the first error reached the caller: $states", states.none { it is AsyncImagePainter.State.Error })

        compose.mainClock.advanceTimeBy(RETRY_AFTER_ERROR_MS + 100)
        compose.waitForIdle()
        assertEquals(2, asked.size)
        assertTrue(states.any { it is AsyncImagePainter.State.Error })

        compose.mainClock.advanceTimeBy(60_000)
        compose.waitForIdle()
        assertEquals("asked a third time", 2, asked.size)
    }
}
