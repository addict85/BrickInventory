package ch.brickinventoryapp.network

import ch.brickinventoryapp.network.di.AccessState
import ch.brickinventoryapp.network.di.ServerGuard
import ch.brickinventoryapp.network.util.NetworkPolicy
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.concurrent.TimeUnit

/**
 * Redirects on the API, SSE and PDF path (review 6, N1). OkHttp followed a 307
 * to any host and sent method and body along — the password from
 * /auth/login, a voucher's PIN. The client therefore follows no redirect
 * (ServerClient.kt, configured the same way here); the guard only follows
 * within the same origin. Two test servers on different ports are two origins.
 *
 * Counter-checks:
 *   A  in nextRedirect(), removed the origin check → red “a
 *      redirect to a different host does not reach it” (200 from B instead of 307)
 *   B  send() follows no redirect (just `chain.proceed`) → red “a
 *      redirect on the same server keeps method, body and token” and
 *      “after 303 it continues with GET without a body” (307 resp. 303 reaches the caller)
 *   C  307/308 treated like 303 (always GET) → red “a redirect on the same
 *      server keeps …” (GET instead of POST)
 */
class RedirectTest {

    private val a = MockWebServer().apply { start() }
    private val b = MockWebServer().apply { start() }

    private val situation = object : AccessState {
        override fun serverUrl() = a.url("/").toString().trimEnd('/')
        override fun token() = "geheim"
        override fun tokenOrigin(): String? = NetworkPolicy.origin(serverUrl())
        override fun generation() = 0L
    }
    private val client = OkHttpClient.Builder()
        .addInterceptor(ServerGuard(situation, true, development = true, sessionExpired = {}))
        .followRedirects(false).followSslRedirects(false)
        .readTimeout(2, TimeUnit.SECONDS).build()

    @After
    fun tearDown() {
        a.shutdown()
        b.shutdown()
    }

    private fun logIn(): Int = client.newCall(
        Request.Builder().url(a.url("/api/v2/auth/login"))
            .post("""{"password":"streng-geheim"}""".toRequestBody()).build()
    ).execute().use { it.code }

    @Test
    fun `a redirect to a different host does not reach it`() {
        a.enqueue(MockResponse().setResponseCode(307).setHeader("Location", b.url("/fang").toString()))
        b.enqueue(MockResponse().setBody("{}"))
        assertEquals(307, logIn())
        assertEquals("B received a request", 0, b.requestCount)
    }

    @Test
    fun `a redirect on the same server keeps method, body and token`() {
        a.enqueue(MockResponse().setResponseCode(307).setHeader("Location", "/api/v2/auth/login2"))
        a.enqueue(MockResponse().setBody("{}"))
        assertEquals(200, logIn())
        a.takeRequest()
        val second = a.takeRequest(1, TimeUnit.SECONDS)!!
        assertEquals("/api/v2/auth/login2", second.path)
        assertEquals("POST", second.method)
        assertEquals("""{"password":"streng-geheim"}""", second.body.readUtf8())
        assertEquals("Bearer geheim", second.getHeader("Authorization"))
    }

    @Test
    fun `after 303 it continues with GET without a body`() {
        a.enqueue(MockResponse().setResponseCode(303).setHeader("Location", "/api/v2/ergebnis"))
        a.enqueue(MockResponse().setBody("{}"))
        assertEquals(200, logIn())
        a.takeRequest()
        val second = a.takeRequest(1, TimeUnit.SECONDS)!!
        assertEquals("GET", second.method)
        assertEquals(0L, second.bodySize)
        assertNull(second.getHeader("Content-Type"))
    }
}
