package ch.brickinventoryapp.data.cache

import ch.brickinventoryapp.model.time.Clock
import okhttp3.CacheControl
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import java.io.IOException
import java.net.HttpURLConnection

/**
 * The preview store's tap in the image client, and the one place thumbnails are kept: a stored copy answers at once,
 * whatever the server is doing, or a wall of tiles would wait out the connection timeout of a home server that is out
 * of reach. A copy older than [PreviewMemory.FRESH_MS] is renewed behind it ([refresh]) and shows the next time.
 * What goes out carries no-store: the HTTP cache holds only full-resolution images, no thumbnail lies on disk twice.
 */
internal class PreviewCacheInterceptor(
    private val preview: PreviewMemory,
    /** Renews a copy that was just shown; called with the request it answered. */
    private val refresh: (Request) -> Unit,
    private val now: () -> Long = Clock.System::now,
) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val address = request.url.toString()
        if (!preview.isPreview(address)) return chain.proceed(request)
        val speculative = request.tag(WarmUp::class.java) != null
        val renewal = request.tag(Renewal::class.java) != null
        if (!speculative && !renewal) {
            previewResponse(request, preview.read(address)?.bytes)?.let { stored ->
                if (!preview.fresh(address, now())) refresh(request)
                return stored
            }
        }
        return ask(chain, request, address, speculative, renewal)
    }

    private fun ask(chain: Interceptor.Chain, request: Request, address: String, speculative: Boolean, renewal: Boolean): Response {
        val outgoing = request.newBuilder().cacheControl(CacheControl.Builder().noStore().build())
        // Unchanged, the server says so in a few bytes instead of sending the image again.
        if (renewal) preview.read(address)?.tag?.let { outgoing.header("If-None-Match", it) }
        val response = chain.proceed(outgoing.build())
        if (response.isSuccessful) {
            // peekBody instead of body.bytes(): the caller still reads the body, which can be read only once.
            val bytes = runCatching { response.peekBody(PREVIEW_MAX_BYTES).bytes() }.getOrNull()
            // Only the warmer's requests carry the tag (PreviewPrewarmer); a warmed image becomes a used one by itself
            // when it is viewed and renewed.
            if (bytes != null && bytes.isNotEmpty()) preview.write(address, bytes, speculative, response.header("ETag"))
        } else if (renewal) {
            when (response.code) {
                HttpURLConnection.HTTP_NOT_MODIFIED -> preview.confirmed(address, now())
                // The server no longer has the image: the copy would otherwise be shown for good.
                HttpURLConnection.HTTP_NOT_FOUND, HttpURLConnection.HTTP_GONE -> preview.remove(address)
            }
        }
        return response
    }

    /**
     * Build a response from stored bytes, or null. Status 200 so that Coil and the HTTP cache treat it like
     * any other; no-store, since the bytes already lie in a persistent store and a second copy costs space.
     */
    private fun previewResponse(request: Request, bytes: ByteArray?): Response? {
        if (bytes == null || bytes.isEmpty()) return null
        return Response.Builder()
            .request(request)
            .protocol(Protocol.HTTP_1_1)
            .code(HttpURLConnection.HTTP_OK)
            .message("from the preview store")
            .header("X-Vorschau-Ablage", "1")
            .header("Cache-Control", "no-store")
            .body(bytes.toResponseBody("image/jpeg".toMediaTypeOrNull()))
            .build()
    }

    private companion object {
        const val PREVIEW_MAX_BYTES = 2L * 1024 * 1024
    }
}

/**
 * Offline fallback of the image client: if the server is unreachable, the images come from the HTTP cache.
 * Tied to the error, not to the connection status: on Wi-Fi the home server can be silent anyway.
 * FORCE_CACHE delivers the copy regardless of its expiry date; without a copy OkHttp answers 504.
 */
internal object OfflineCacheFallback : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        return try {
            chain.proceed(request)
        } catch (_: IOException) {
            chain.proceed(request.newBuilder().cacheControl(CacheControl.FORCE_CACHE).build())
        }
    }
}
