package ch.brickinventoryapp.dataremote

import ch.brickinventoryapp.dataremote.api.RotationApi
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.dataremote.testing.completingConverter
import ch.brickinventoryapp.dataremote.token.ExchangeOutcome
import ch.brickinventoryapp.dataremote.token.ServerTokenRotator
import ch.brickinventoryapp.dataremote.token.TokenLimit
import ch.brickinventoryapp.dataremote.token.TokenRotator
import ch.brickinventoryapp.dataremote.token.TokenStatus
import ch.brickinventoryapp.dataremote.token.TokenSwap
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.network.di.AccessState
import ch.brickinventoryapp.network.di.PLACEHOLDER_BASE
import ch.brickinventoryapp.network.di.ServerGuard
import ch.brickinventoryapp.network.util.NetworkPolicy
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.Retrofit
import java.io.File
import java.io.IOException
import java.util.Collections
import java.util.concurrent.TimeUnit

/**
 * The swap of the token in the real network path: guard, rotator and TokenSwap, against a test server that rejects the old token
 * or requests the swap via header. The test server speaks http
 * on localhost; the guard therefore runs as in the debug build (development = true).
 *
 * Counter-checks:
 *   A  in ServerGuard the branch for 401 `token_rotation_noetig` removed →
 *      red “a rejected old token is swapped and the request retried”
 *      (401 instead of 200, session expired reported)
 *   B  the branch for the header removed → red “the header swaps in the
 *      background, once” (timeout, no swap)
 *   C  RotationApi.rotateToken again as `suspend` (via the dispatcher) →
 *      red “simultaneously rejected requests do not block the swap”
 *      (timeout: both slots wait for the swap, the swap for
 *      a slot)
 * Counter-checks:
 *   D  in TokenSwap the check `state() != before` before the retry
 *      removed → red “a server switch during the retry …” (LATER)
 *   E  in the guard again the old rule (header only dropped if it is the current
 *      token) → red “a self-set old token goes out … after the server switch”
 *   F  in ServerTokenRotator.rotate() a fixed foreign origin instead of the
 *      request URL → red “a rejected old token is swapped …”,
 *      “simultaneously rejected …”, “the header swaps …” (nothing saved)
 */
class TokenRotationTest {

    private val server = MockWebServer()
    private val events: MutableList<String> = Collections.synchronizedList(mutableListOf())
    private val dir = File(System.getProperty("java.io.tmpdir"), "bim-rot-${System.nanoTime()}")

    @Volatile private var saved = "alt"

    @Volatile private var expired = 0

    /** Set: the swap answers like this (e.g. 503) instead of swapping. */
    @Volatile private var rotationMute: (() -> MockResponse)? = null

    /** Set after a server switch in the test; otherwise the test server. */
    @Volatile private var moved: String? = null
    private fun address() = moved ?: server.url("/").toString().trimEnd('/')
    private val situation = object : AccessState {
        override fun serverUrl() = address()
        override fun token() = saved
        override fun tokenOrigin(): String? = NetworkPolicy.origin(serverUrl())
        override fun generation() = limit.generation
    }
    private val limit = TokenLimit()

    /** Real threads: the swap runs here against a real test server. */
    private val background = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** Like PreferencesManager.tokenStatus(): without binding the registered address counts. */
    private fun state() = TokenStatus(saved, NetworkPolicy.origin(address()), limit.generation)

    private fun swapFor(k: () -> TokenRotator, save: (String) -> Unit) = TokenSwap(
        state = { state() },
        replace = { before, newValue, h -> limit.replaceIf(before, h, { state() }) { save(newValue) } },
        rotate = { k().rotate(it) },
        pauses = listOf(50, 50, 50),
        background = background,
    )

    init {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty().substringBefore('?')
                val bearer = request.getHeader("Authorization")?.removePrefix("Bearer ")
                events += "$path $bearer"
                return when {
                    path == "/api/v2/auth/rotate-token" && rotationMute != null -> rotationMute!!.invoke()
                    path == "/api/v2/auth/rotate-token" -> MockResponse().setBody(
                        """{"success":true,"token":"neu","token_info":{"scope":"app","never_expires":true,
                           "rotation_due":false},"old_valid_until":"2026-10-30T12:05:00Z","overlap_seconds":300}"""
                    )
                    path == "/api/v2/sets" && bearer == "alt" ->
                        MockResponse().setResponseCode(401).setBody("""{"success":false,"code":"token_rotation_required"}""")
                    path == "/api/v2/parts" && bearer == "alt" ->
                        MockResponse().setHeader("X-Token-Rotation", "faellig").setBody("""{"success":true}""")
                    else -> MockResponse().setBody("""{"success":true}""")
                }
            }
        }
        server.start()
    }

    private val rotator: TokenRotator
    private val swapping = swapFor({ rotator }) {
        events += "speichere $it"
        saved = it
    }
    private val client = OkHttpClient.Builder()
        .addInterceptor(ServerGuard(situation, true, development = true, sessionExpired = { expired++ }, rotation = swapping))
        .readTimeout(2, TimeUnit.SECONDS).build()

    /** As in NetworkModule: the swap on its own client, whose guard has no rotation reason. */
    private val rotationClient = OkHttpClient.Builder()
        .addInterceptor(ServerGuard(situation, true, development = true, sessionExpired = { expired++ }))
        .readTimeout(2, TimeUnit.SECONDS).build()

    init {
        rotator = rotatorOn(rotationClient, PLACEHOLDER_BASE)
    }

    private fun rotatorOn(c: OkHttpClient, base: String): TokenRotator = ServerTokenRotator(
        Retrofit.Builder().baseUrl(base).client(c)
            .addConverterFactory(completingConverter())
            .build().create(RotationApi::class.java),
        Dispatchers.IO,
    )

    @After
    fun tearDown() {
        background.cancel()
        server.shutdown()
        dir.deleteRecursively()
    }

    private fun fetch(path: String) = client.newCall(Request.Builder().url(server.url(path)).build()).execute().use { it.code }

    @Test
    fun `a rejected old token is swapped and the request retried`() {
        assertEquals(200, fetch("/api/v2/sets"))
        assertEquals(
            listOf("/api/v2/sets alt", "/api/v2/auth/rotate-token alt", "speichere neu", "/api/v2/sets neu"),
            events.toList()
        )
        assertEquals("A switch is not an expired session", 0, expired)
    }

    /**
     * Rejected requests wait in the interceptor for the swap and occupy
     * their slots in the dispatcher meanwhile. If the swap itself needs one, it waits forever.
     */
    @Test
    fun `simultaneously rejected requests do not block the swap`() {
        val places = okhttp3.Dispatcher().apply { maxRequestsPerHost = 2 }
        lateinit var k: TokenRotator
        val t = swapFor({ k }) { saved = it }
        val c = OkHttpClient.Builder().dispatcher(places)
            .addInterceptor(ServerGuard(situation, true, development = true, sessionExpired = { expired++ }, rotation = t))
            .readTimeout(2, TimeUnit.SECONDS).build()
        // The worst case: the swap on the very client whose slots the rejected requests hold.
        k = rotatorOn(c, server.url("/").toString())
        val codes: MutableList<Int> = Collections.synchronizedList(mutableListOf())
        repeat(2) {
            c.newCall(Request.Builder().url(server.url("/api/v2/sets")).build()).enqueue(object : okhttp3.Callback {
                override fun onFailure(call: okhttp3.Call, e: IOException) { codes += -1 }
                override fun onResponse(call: okhttp3.Call, response: okhttp3.Response) { response.use { codes += it.code } }
            })
        }
        TestApi.pollUntil("beide Antworten") { codes.size == 2 }
        assertEquals(listOf(200, 200), codes.toList())
        assertEquals(1, events.count { it.startsWith("/api/v2/auth/rotate-token") })
    }

    @Test
    fun `the header swaps in the background, once`() {
        assertEquals(200, fetch("/api/v2/parts"))
        assertEquals(200, fetch("/api/v2/parts"))
        TestApi.pollUntil("Tausch") { saved == "neu" }
        Thread.sleep(100)
        assertEquals(1, events.count { it.startsWith("/api/v2/auth/rotate-token") })
        assertEquals("speichere neu", events.last { it.startsWith("speichere") })
    }

    /**
     * The response to the swap gets lost, and meanwhile the app switches the server
     * (saveServerUrl: token gone, new address). The old token must never reach the new
     * server — neither via a retry nor in the self-set header.
     */
    @Test
    fun `a server switch during the retry does not send the old token to the new server`() {
        val newer = MockWebServer()
        val there: MutableList<String?> = Collections.synchronizedList(mutableListOf())
        newer.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                there += request.getHeader("Authorization")
                return MockResponse().setResponseCode(503)
            }
        }
        newer.start()
        try {
            rotationMute = {
                kotlinx.coroutines.runBlocking {
                    limit.write {
                        saved = ""
                        moved = newer.url("/").toString().trimEnd('/')
                    }
                }
                MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)
            }
            val outcome = kotlinx.coroutines.runBlocking { swapping.swap("alt") }
            assertEquals(ExchangeOutcome.DISCARDED, outcome)
            assertTrue(events.any { it.startsWith("/api/v2/auth/rotate-token alt") })
            assertEquals("The new server saw: $there", 0, there.size)
            assertEquals("", saved)
        } finally {
            newer.shutdown()
        }
    }

    /** The same without the check in the swap: then the guard holds back the header. */
    @Test
    fun `a self-set old token goes out without header after the server switch`() {
        val newer = MockWebServer()
        val there: MutableList<String?> = Collections.synchronizedList(mutableListOf())
        newer.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                there += request.getHeader("Authorization")
                return MockResponse().setResponseCode(401).setBody("""{"success":false,"code":"token_invalid"}""")
            }
        }
        newer.start()
        try {
            saved = ""
            moved = newer.url("/").toString().trimEnd('/')
            val r = kotlinx.coroutines.runBlocking { rotator.rotate("alt") }
            assertTrue(r is Outcome.Failure)
            assertEquals(listOf<String?>(null), there.toList())
        } finally {
            newer.shutdown()
        }
    }
}
