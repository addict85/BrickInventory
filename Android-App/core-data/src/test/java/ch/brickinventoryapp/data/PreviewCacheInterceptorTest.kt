package ch.brickinventoryapp.data

import ch.brickinventoryapp.data.cache.PreviewCacheInterceptor
import ch.brickinventoryapp.data.cache.PreviewMemory
import ch.brickinventoryapp.data.cache.PreviewRefresh
import ch.brickinventoryapp.data.cache.WarmUp
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.security.StoreCipher
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException

/**
 * The preview store's tap in the image client, against a test server: it stores a fetched preview without taking
 * the body from the caller, shows a stored one at once whatever the server does, renews an old one behind it, and
 * stores the warmer's requests as speculative.
 *
 * Counter-checks (measured red as patches):
 *   interceptor-reads-body        body.bytes() instead of peekBody → red “a fetched preview …”
 *   interceptor-without-marker         speculative always false → red “a request of the warmer …”
 *   (19.12.2026; the store is now the only place of thumbnails)
 *   interceptor-without-fresh-answer   the fresh() shortcut removed → red “a fresh preview answers from the store …”
 *                                      (five requests, the stored stamp moves)
 *   (27.12.2026; an old copy no longer waits for the server)
 *   interceptor-waits-for-the-server   the store answers only fresh() copies → red “a server that is silent …”
 *   renewal-without-tag                If-None-Match not sent, or the ETag not stored → red “an old preview …”
 *   renewal-does-not-confirm           confirmed() removed → red there too (asked again on the next view)
 *   renewal-keeps-a-gone-image         remove() on 404 removed → red “an image gone from the server …”
 *   renewal-without-pause              pause() empty → red “a silent server is asked once …” (three requests)
 *   interceptor-stores-in-http-cache   the no-store on the outgoing request removed → red there too (the HTTP cache
 *                                      holds the thumbnail)
 */
class PreviewCacheInterceptorTest {

    private val root = File(System.getProperty("java.io.tmpdir"), "bim-abgriff-${System.nanoTime()}")
    private val memory = PreviewMemory({ root }, StoreCipher { ByteArray(32) { 4 } }) { ByteArray(32) { 14 } }
    private val server = MockWebServer().apply { start() }
    private var time = System.currentTimeMillis()
    private val renewal = PreviewRefresh { time }
    private val client = with(renewal)
    private val image = "JPEG-75192".toByteArray()
    private val http = File(System.getProperty("java.io.tmpdir"), "bim-abgriff-http-${System.nanoTime()}")

    @After
    fun tearDown() {
        runCatching { server.shutdown() }
        root.deleteRecursively()
        http.deleteRecursively()
    }

    /** The image client with its renewals, as NetworkModule wires them. */
    private fun with(renewal: PreviewRefresh, cache: okhttp3.Cache? = null): OkHttpClient =
        OkHttpClient.Builder().addInterceptor(PreviewCacheInterceptor(memory, renewal::request) { time }).cache(cache).build()
            .also { renewal.client = it.newBuilder().dispatcher(renewal.dispatcher).build() }

    /** Until every renewal has been answered and stored. */
    private fun settled() = TestApi.pollUntil("renewals done") { renewal.dispatcher.runningCallsCount() == 0 }

    private fun old(address: String, tag: String? = null, bytes: ByteArray = image) {
        memory.write(address, bytes, tag = tag)
        root.walkTopDown().filter { it.isFile }.forEach { it.setLastModified(time - PreviewMemory.FRESH_MS - 60_000) }
    }

    private fun address(path: String) = server.url(path).toString()

    private fun fetch(url: String, tag: Boolean = false): Pair<Int, ByteArray> {
        val request = Request.Builder().url(url).apply { if (tag) tag(WarmUp::class.java, WarmUp) }.build()
        return client.newCall(request).execute().use { it.code to it.body.bytes() }
    }

    @Test
    fun `a fetched preview is stored, and the caller gets it whole`() {
        server.enqueue(MockResponse().setBody(Buffer().write(image)))
        server.enqueue(MockResponse().setBody("voll"))
        val preview = address("/images/set/75192-1?thumb=1")
        val full = address("/images/set/75192-1")

        val (code, body) = fetch(preview)
        fetch(full)

        assertEquals(200, code)
        assertArrayEquals("The caller no longer gets the body", image, body)
        assertArrayEquals(image, memory.read(preview)?.bytes)
        assertNull("The full resolution lands in the store", memory.read(full))
        assertNull("The tap sets a conditional request itself", server.takeRequest().getHeader("If-None-Match"))
    }

    @Test
    fun `without a server the preview comes from the store`() {
        val preview = address("/images/set/10179-1?thumb=1")
        memory.write(preview, image)
        server.shutdown()

        val (code, body) = fetch(preview)

        assertEquals(200, code)
        assertArrayEquals(image, body)
    }

    @Test
    fun `a server that is silent does not hold up a stored preview`() {
        val preview = address("/images/set/10294-1?thumb=1")
        old(preview)
        server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE))

        val start = System.nanoTime()
        assertArrayEquals(image, fetch(preview).second)
        assertTrue("waited for the server", System.nanoTime() - start < 5_000_000_000L)
        renewal.dispatcher.cancelAll()
    }

    @Test
    fun `an old preview is renewed behind the screen, unchanged at the price of a 304`() {
        val preview = address("/images/set/10295-1?thumb=1")
        old(preview, tag = "\"a\"")
        server.enqueue(MockResponse().setResponseCode(304))
        assertArrayEquals(image, fetch(preview).second)
        assertEquals("\"a\"", server.takeRequest().getHeader("If-None-Match"))
        settled()
        fetch(preview)
        assertEquals("confirmed, it is fresh again", 1, server.requestCount)

        time += PreviewMemory.FRESH_MS + 60_000
        server.enqueue(MockResponse().setBody("new").setHeader("ETag", "\"b\""))
        assertArrayEquals("the copy shows at once", image, fetch(preview).second)
        settled()
        assertEquals("the changed image shows on the next view", "new", String(fetch(preview).second))
        assertEquals("\"b\"", memory.read(preview)?.tag)
    }

    @Test
    fun `an image gone from the server is not shown for good`() {
        val preview = address("/images/set/10296-1?thumb=1")
        old(preview)
        repeat(2) { server.enqueue(MockResponse().setResponseCode(404)) }
        fetch(preview)
        settled()
        assertEquals(404, fetch(preview).first)
    }

    @Test
    fun `a silent server is asked once, not for every tile`() {
        val wall = (1..3).map { address("/images/set/$it-1?thumb=1") }.onEach { old(it) }
        server.shutdown()
        var asked = 0
        val counted = OkHttpClient.Builder().addInterceptor {
            asked++
            throw IOException("no route")
        }
            .dispatcher(renewal.dispatcher).build()
        renewal.client = counted
        for (tile in wall) {
            assertArrayEquals(image, fetch(tile).second)
            settled()
        }
        assertEquals("asked on although nothing answered", 1, asked)
        time += PreviewRefresh.PAUSE_MS + 1
        fetch(wall[1])
        settled()
        assertEquals("after the pause it is asked again", 2, asked)
    }

    @Test
    fun `a request of the warmer is stored speculatively, a call as used`() {
        server.enqueue(MockResponse().setBody(Buffer().write(image)))
        server.enqueue(MockResponse().setBody(Buffer().write(image)))
        val preview = address("/images/set/42115-1?thumb=1")
        val oneTag = 24L * 3600 * 1000
        fun old() = System.currentTimeMillis() - root.walkTopDown().single { it.isFile }.lastModified()

        fetch(preview, tag = true)
        assertTrue("Prewarmed, but stored with a fresh timestamp", old() > oneTag)
        fetch(preview)
        settled()
        assertFalse("Viewed, but still stored as prewarmed", old() > oneTag)
    }

    @Test
    fun `a fresh preview answers from the store, the HTTP cache holds none`() {
        val cache = okhttp3.Cache(http, 1024L * 1024)
        val cached = with(renewal, cache)
        server.enqueue(MockResponse().setBody(Buffer().write(image)).setHeader("Cache-Control", "max-age=3600"))
        val preview = address("/images/set/60337-1?thumb=1")
        fun fetch() = cached.newCall(Request.Builder().url(preview).build()).execute().use { it.body.bytes() }

        fetch()
        // An hour old but fresh: a rewrite on any answer would move this stamp.
        val stamp = System.currentTimeMillis() - 3_600_000L
        val stored = root.walkTopDown().single { it.isFile }.apply { setLastModified(stamp) }
        repeat(4) { assertArrayEquals(image, fetch()) }
        assertEquals("fresh, the store answers", 1, server.requestCount)
        assertEquals("an answer wrote the preview again", stamp / 1000, stored.lastModified() / 1000)
        assertEquals("the thumbnail lies only in the store", 0L, cache.size())
    }
}
