package ch.brickinventoryapp.data.cache

import okhttp3.CacheControl
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import java.io.IOException

/**
 * The preview store's tap in the image client: stores successful previews and
 * steps in with them when network and cache deliver nothing.
 */
internal class PreviewCacheInterceptor(private val preview: PreviewMemory) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val address = request.url.toString()
        if (!preview.isPreview(address)) return chain.proceed(request)
        // No own If-None-Match: OkHttp performs the conditional request itself; a header
        // set by hand would make it bypass its cache. The store fills up
        // on success and steps in only when nothing else works.
        val response = try {
            chain.proceed(request)
        } catch (e: IOException) {
            previewResponse(request, preview.read(address)) ?: throw e
        }
        val speculative = request.tag(WarmUp::class.java) != null
        return when {
            // A cache hit or a 304 brings bytes the store already holds: re-encrypting and rewriting them
            // (and listing the folder for cleanup) held an image slot for every tile shown again.
            response.isSuccessful && response.networkResponse?.code != HTTP_OK && preview.has(address) -> {
                if (!speculative) preview.touch(address)
                response
            }
            response.isSuccessful -> {
                // peekBody instead of body.bytes(): the caller still reads the body, which can be read only once.
                val bytes = runCatching { response.peekBody(PREVIEW_MAX_BYTES).bytes() }.getOrNull()
                // Only the warmer's requests carry the tag (PreviewPrewarmer); a warmed image becomes a
                // used one by itself on the first real call.
                if (bytes != null && bytes.isNotEmpty()) preview.write(address, bytes, speculative)
                response
            }
            // 504 comes from the forced cache further down if nothing lay there: a case for the store too.
            response.code == HTTP_GATEWAY_TIMEOUT ->
                previewResponse(request, preview.read(address))?.also { response.close() } ?: response
            else -> response
        }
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
            .code(HTTP_OK)
            .message("from the preview store")
            .header("X-Vorschau-Ablage", "1")
            .header("Cache-Control", "no-store")
            .body(bytes.toResponseBody("image/jpeg".toMediaTypeOrNull()))
            .build()
    }

    private companion object {
        const val HTTP_OK = 200
        const val HTTP_GATEWAY_TIMEOUT = 504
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
