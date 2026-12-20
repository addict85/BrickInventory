package ch.brickinventoryapp.data

import ch.brickinventoryapp.data.cache.OfflineCacheFallback
import okhttp3.Cache
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/**
 * The image client's offline fallback against a test server with a real HTTP cache: while the server
 * answers, the cache follows its headers; once the server is gone, an expired copy is still served,
 * and without a copy the call ends in 504 instead of an exception.
 *
 * Counter-checks (each alone, seen red):
 *   the catch rethrows instead of retrying with FORCE_CACHE → red “an expired copy is served …” (IOException)
 *   FORCE_CACHE replaced by FORCE_NETWORK → red “an expired copy is served …”
 *   the forced cache tried first on every request, not only after an error → red “while the server answers …”
 */
class OfflineCacheFallbackTest {

    private val server = MockWebServer().apply { start() }
    private val folder = File(System.getProperty("java.io.tmpdir"), "bim-offline-${System.nanoTime()}")
    private val client = OkHttpClient.Builder().addInterceptor(OfflineCacheFallback).cache(Cache(folder, 1024L * 1024)).build()

    @After
    fun tearDown() {
        val _ = runCatching { server.shutdown() }
        folder.deleteRecursively()
    }

    private fun get(path: String): Pair<Int, String> =
        client.newCall(Request.Builder().url(server.url(path)).build()).execute().use { it.code to it.body.string() }

    @Test
    fun `while the server answers the cache headers count, an expired copy is fetched again`() {
        server.enqueue(MockResponse().setBody("old").setHeader("Cache-Control", "max-age=0"))
        server.enqueue(MockResponse().setBody("new").setHeader("Cache-Control", "max-age=0"))

        assertEquals(200 to "old", get("/images/set/75192-1"))
        assertEquals(200 to "new", get("/images/set/75192-1"))
        assertEquals(2, server.requestCount)
    }

    @Test
    fun `an expired copy is served once the server is gone, without a copy the call ends in 504`() {
        server.enqueue(MockResponse().setBody("cached").setHeader("Cache-Control", "max-age=0"))
        assertEquals(200 to "cached", get("/images/set/10294-1"))
        val unknown = server.url("/images/set/42115-1")
        server.shutdown()

        assertEquals("an expired copy is served", 200 to "cached", get("/images/set/10294-1"))
        val code = client.newCall(Request.Builder().url(unknown).build()).execute().use { it.code }
        assertEquals("without a copy the forced cache answers 504", 504, code)
    }
}
