package ch.brickinventoryapp.dataremote

import ch.brickinventoryapp.dataremote.client.networkRecording
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.logging.HttpLoggingInterceptor
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Collections

/**
 * What the network log writes in the debug build: neither token nor bodies (that a release build writes nothing
 * is LogWithoutAndroidTest's). That nobody but log/AppLog.kt writes is the detekt rule RawLog's job.
 *
 * Counter-checks:
 *   B  networkRecording() with Level.BODY → red “the network log names neither
 *      token nor body” (password and response body in the log)
 *   C  redactHeader("Authorization") removed → red “… even with a raised
 *      level” (bearer token in the log)
 *   E  networkRecording() writes the line without withoutQuery() → red “the network log
 *      drops the query string” (the search term and the token in the address)
 */
class LogTest {

    private val server = MockWebServer()

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun recording(level: HttpLoggingInterceptor.Level?): List<String> {
        val rows = Collections.synchronizedList(mutableListOf<String>())
        val reader = networkRecording { rows += it }
        level?.let { reader.level = it }
        server.enqueue(MockResponse().setHeader("Set-Cookie", "sid=geheim-antwort").setBody("geheim-rumpf"))
        val c = OkHttpClient.Builder().addInterceptor(reader).build()
        c.newCall(
            Request.Builder().url(server.url("/api/v2/auth/login"))
                .header("Authorization", "Bearer geheim-token").header("Cookie", "sid=geheim-sitzung")
                .post("""{"password":"geheim-pw"}""".toRequestBody("application/json".toMediaType())).build()
        )
            .execute().use { it.body.string() }
        return rows.toList()
    }

    @Test
    fun `the network log names neither token nor body`() {
        val rows = recording(null)
        assertTrue(rows.toString(), rows.any { it.startsWith("--> POST") } && rows.any { it.startsWith("<-- 200") })
        assertTrue(rows.toString(), rows.none { "geheim" in it })
    }

    @Test
    fun `the network log drops the query string`() {
        val rows = Collections.synchronizedList(mutableListOf<String>())
        server.enqueue(MockResponse().setBody("{}"))
        val c = OkHttpClient.Builder().addInterceptor(networkRecording { rows += it }).build()
        c.newCall(Request.Builder().url(server.url("/api/v2/sets?search=geheim-suche&token=geheim-token")).build())
            .execute().use { it.body.string() }
        assertTrue(rows.toString(), rows.any { it.startsWith("--> GET") && "/api/v2/sets?…" in it })
        assertTrue(rows.toString(), rows.none { "geheim" in it })
    }

    @Test
    fun `the network log redacts token and session even with a raised level`() {
        val rows = recording(HttpLoggingInterceptor.Level.HEADERS)
        assertTrue("The headers are there, only redacted: $rows", rows.any { it.startsWith("Authorization:") })
        assertTrue(rows.toString(), rows.none { "geheim" in it })
    }
}
