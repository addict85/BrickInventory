package ch.brickinventoryapp.network

import ch.brickinventoryapp.model.trust.SessionBound
import ch.brickinventoryapp.network.di.AccessState
import ch.brickinventoryapp.network.di.ServerGuard
import ch.brickinventoryapp.network.util.NetworkPolicy
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * A request tagged with its session, against an account switch at every point where the guard reads the access: the
 * next account's token never goes along with it.
 *
 * Counter-checks (patches under test-counterchecks/, measured 27.12.2026):
 *   A  intercept() without the check of the tag → red “a switch before or while …” (the request arrives as account B)
 *   B  followUp() without the check of the tag → red “a request that left without a token …”
 */
class SessionBoundTest {

    private val server = MockWebServer().apply { start() }

    /** What the store does at a sign-in: the generation first, then the token. */
    private inner class Account(var token: String) : AccessState {
        var generation = 1L

        /** Runs once when the guard asks for the named value, before it gets it. */
        var before: Pair<String, () -> Unit>? = null

        private fun asked(what: String) {
            before?.takeIf { it.first == what }?.let {
                before = null
                it.second()
            }
        }

        fun switchTo(next: String) {
            generation++
            token = next
        }

        override fun serverUrl() = server.url("/").toString().trimEnd('/').also { asked("serverUrl") }
        override fun token(): String {
            asked("token")
            return token
        }
        override fun tokenOrigin(): String? = NetworkPolicy.origin(server.url("/").toString()).also { asked("origin") }
        override fun generation(): Long {
            asked("generation")
            return generation
        }
    }

    private val account = Account("token-a")

    private val client = OkHttpClient.Builder()
        .addInterceptor(ServerGuard(account, true, development = true, sessionExpired = { }))
        .readTimeout(2, TimeUnit.SECONDS).build()

    @After
    fun tearDown() = server.shutdown()

    private fun execute(session: SessionBound?): Result<Int> = runCatching {
        val request = Request.Builder().url(server.url("/api/v2/sets")).tag(SessionBound::class.java, session).build()
        client.newCall(request).execute().use { it.code }
    }

    @Test
    fun `a switch before or while the guard reads the access sends nothing`() {
        repeat(4) { server.enqueue(MockResponse().setBody("{}")) }
        for (moment in listOf("generation", "serverUrl", "token")) {
            val session = SessionBound(account.generation)
            account.before = moment to { account.switchTo("token-b") }
            val r = execute(session)
            assertTrue("$moment: a lost connection to the caller, got $r", r.exceptionOrNull() is IOException)
        }
        assertEquals("nothing left the device", 0, server.requestCount)
        // After the token is read it may go: it is still the old account's.
        account.switchTo("token-a")
        account.before = "origin" to { account.switchTo("token-b") }
        assertEquals(200, execute(SessionBound(account.generation)).getOrThrow())
        assertEquals("Bearer token-a", server.takeRequest().getHeader("Authorization"))
    }

    @Test
    fun `an unchanged session and an untagged request go out`() {
        repeat(2) { server.enqueue(MockResponse().setBody("{}")) }
        assertEquals(200, execute(SessionBound(account.generation)).getOrThrow())
        account.before = "token" to { account.switchTo("token-b") }
        assertEquals(200, execute(session = null).getOrThrow())
        assertEquals(listOf("Bearer token-a", "Bearer token-b"), List(2) { server.takeRequest().getHeader("Authorization") })
    }

    @Test
    fun `a request that left without a token is not repeated with the next account's`() {
        server.enqueue(MockResponse().setResponseCode(401).setBody("{}"))
        server.enqueue(MockResponse().setBody("{}"))
        account.token = ""
        account.before = "origin" to { account.switchTo("token-b") }
        assertEquals(401, execute(SessionBound(account.generation)).getOrThrow())
        assertEquals(1, server.requestCount)
    }
}
