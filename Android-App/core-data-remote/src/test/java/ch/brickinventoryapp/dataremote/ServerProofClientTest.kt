package ch.brickinventoryapp.dataremote

import ch.brickinventoryapp.dataremote.client.ServerProofClient
import ch.brickinventoryapp.dataremote.device.TokenMirror
import ch.brickinventoryapp.dataremote.token.TokenStatus
import ch.brickinventoryapp.dataremote.token.TokenStore
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.trust.CertificateUnresolved.Kind
import ch.brickinventoryapp.model.trust.sheetPinKey
import ch.brickinventoryapp.security.CertificateQuestion
import ch.brickinventoryapp.security.PinStore
import ch.brickinventoryapp.security.PinTrust
import ch.brickinventoryapp.security.spkiFingerprint
import ch.brickinventoryapp.security.testing.PublicTls
import ch.brickinventoryapp.security.testing.PublicTls.Side
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.IOException
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import javax.net.ssl.SSLContext

/**
 * The whole way over real TLS: a signed-in app without a pin asks its server for the proof before anything else, and
 * whatever comes back instead of one leaves the dialog as it was. The server's answer is computed here on its own.
 *
 * Counter-checks (measured 25.12.2026, patches in test-counterchecks/):
 *   A  the token sent along with the request for the proof → red “the first thing out is the question …”
 *   B  ShortAnswer removed → red “whatever is no proof leaves the dialog” (the endless answer)
 *   C  followRedirects(true) → red “a redirect is not followed”
 *   D  the pause after a failed answer removed → red “after a failure the server is asked again only later”
 *   E  the token's origin not compared → red “without a sign-in for this server nothing is asked”
 *   F  the wiped token read as signed out → red “locked, there is neither a request nor a question”
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ServerProofClientTest {

    private val token = "ab".repeat(32)
    private val server = MockWebServer()
    private val question = CertificateQuestion()
    private val seen = CopyOnWriteArrayList<RecordedRequest>()
    private var now = 0L

    /** What the server answers to the question for its proof, from the request's fields. */
    private var answer: (id: String, nonce: String) -> MockResponse = { _, nonce -> proof(nonce) }

    private val pins = object : PinStore {
        val map = mutableMapOf<String, String>()
        override fun pin(key: String) = map[key]
        override fun rememberPin(key: String, fingerprint: String) { map[key] = fingerprint }
    }

    private val device = object : TokenMirror {
        override val serverUrlState = MutableStateFlow<String?>(null)
        override val authTokenState = MutableStateFlow<String?>(token)
        override val tokenOriginState = MutableStateFlow<String?>(null)
        override val pairingTargetState = MutableStateFlow<String?>(null)
        override fun tokenGeneration() = 0L
        override fun waitOnStart() = Unit
        override fun onServerSwitch(listener: () -> Unit) = Unit
        override suspend fun tokenStatus(): TokenStatus = error("not asked")
        override suspend fun replaceSwappedToken(before: TokenStatus, newValue: String, requestOrigin: String?) = false
    }

    @Before
    fun launch() = launch(Side.OWN)

    private fun launch(side: Side) {
        server.useHttps(PublicTls.sockets(side), false)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                seen += request
                if (request.path?.endsWith("/api/v2/auth/server-proof") != true) return MockResponse().setBody("ok")
                val body = Json.parseToJsonElement(request.body.clone().readUtf8()).jsonObject
                return answer(body.getValue("id").jsonPrimitive.content, body.getValue("nonce").jsonPrimitive.content)
            }
        }
        device.serverUrlState.value = server.url("/brick").toString()
        device.tokenOriginState.value = "https://${key()}"
    }

    @After
    fun tearDown() = server.shutdown()

    private fun key() = "${server.hostName}:${server.port}"
    private val ownLeaf = spkiFingerprint(Side.OWN.certificate)
    private val otherLeaf = spkiFingerprint(Side.OTHER.certificate)

    private fun hash(text: String) = MessageDigest.getInstance("SHA-256").digest(text.toByteArray())
    private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }

    /** The answer of a server that knows [token] and shows [spki] (src/account/deviceAuth/serverProof.ts). */
    private fun proof(nonce: String, spki: String = ownLeaf, port: Int = server.port, padding: String = ""): MockResponse {
        val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(hash(token), "HmacSHA256")) }
        val lines = listOf("brickinventory-server-proof:v1", nonce, server.hostName, port, spki).joinToString("\n")
        val hmac = Base64.getEncoder().encodeToString(mac.doFinal(lines.toByteArray()))
        return MockResponse().setBody("""{"success":true,"spki":"$spki","proof":"$hmac","later_field":"$padding"}""")
    }

    private fun asking(timeoutMillis: Long = 20_000) = ServerProofClient(device, BrickJson, timeoutMillis) { now }
    private var confirmation = asking()

    /** A new TLS context per request: a resumed session would show the trust check no certificate. */
    private fun client(): OkHttpClient {
        val system = PublicTls.system()
        val tm = PinTrust(
            system,
            pins,
            ownServer = ::key,
            question = question,
            foreignHosts = system,
            confirmation = confirmation,
        )
        return OkHttpClient.Builder()
            .sslSocketFactory(SSLContext.getInstance("TLS").apply { init(null, arrayOf(tm), null) }.socketFactory, tm)
            .readTimeout(30, TimeUnit.SECONDS).build()
    }

    private fun fetch(): Boolean = try {
        val r = Request.Builder().url(server.url("/brick/api/v2/sets")).header("Authorization", "Bearer $token").build()
        client().newCall(r).execute().use { it.isSuccessful }
    } catch (_: IOException) { false }

    private fun asked() = seen.count { it.path!!.endsWith("/server-proof") }

    @Test
    fun `the first thing out is the question for the proof, without token or hash`() {
        assertTrue(fetch())
        assertNull("no dialog", question.open.value)
        assertEquals(listOf("/brick/api/v2/auth/server-proof", "/brick/api/v2/sets"), seen.map { it.path })
        assertEquals(ownLeaf, pins.map[sheetPinKey(key())])

        val sent = seen.first()
        val whole = sent.requestLine + sent.headers + sent.body.clone().readUtf8()
        for (secret in listOf(token, hex(hash(token)), Base64.getEncoder().encodeToString(hash(token)))) {
            assertFalse("the token or its hash went to an unconfirmed server", secret in whole)
        }
        assertNull(sent.getHeader("Authorization"))
        val fields = Json.parseToJsonElement(sent.body.clone().readUtf8()).jsonObject
        assertEquals(setOf("id", "nonce"), fields.keys)
        assertEquals(hex(hash("brickinventory-server-proof-id:v1:${hex(hash(token))}")), fields.getValue("id").jsonPrimitive.content)
        assertEquals("the unconfirmed connection carried one request", listOf(0, 0), seen.map { it.sequenceNumber })
    }

    @Test
    fun `a machine in between that passes the question on is found out`() {
        // It holds a valid certificate for the name; the real server behind it vouches for its own key only.
        answer = { _, nonce -> proof(nonce, spki = otherLeaf) }
        assertFalse(fetch())
        assertEquals(Kind.PROOF_MISMATCH, question.open.value?.kind)
        assertEquals("no token went out", 1, seen.size)
        assertTrue(pins.map.isEmpty())
    }

    @Test
    fun `whatever is no proof leaves the dialog as it was`() {
        var old: MockResponse? = null
        answer = { _, nonce -> proof(nonce).also { old = it } }
        assertTrue(fetch())
        val replay = old!!
        val noProof = mapOf<String, (String) -> MockResponse>(
            "an older server" to { _ -> MockResponse().setResponseCode(404).setBody("""{"error":"x"}""") },
            "a server without its certificate" to { _ -> MockResponse().setResponseCode(503) },
            "too many questions" to { _ -> MockResponse().setResponseCode(429) },
            "a page" to { _ -> MockResponse().setBody("<html>") },
            "missing fields" to { _ -> MockResponse().setBody("""{"success":true}""") },
            "an old answer" to { _ -> replay.clone() },
            "an unknown token" to { _ -> MockResponse().setBody("""{"success":true,"spki":"$ownLeaf","proof":"${Base64.getEncoder().encodeToString(ByteArray(32))}"}""") },
            // A valid proof, so that only its length speaks against it: nobody unconfirmed fills the memory.
            "an endless answer" to { nonce -> proof(nonce, padding = "a".repeat(1_000_000)) },
            "a closed connection" to { _ -> MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST) },
        )
        for ((what, reply) in noProof) {
            pins.map.clear()
            question.discard()
            seen.clear()
            now += TimeUnit.HOURS.toMillis(1)
            answer = { _, nonce -> reply(nonce) }
            assertFalse(what, fetch())
            assertEquals(what, Kind.FIRST_CONTACT, question.open.value?.kind)
            assertEquals("$what: one question, nothing else", 1, seen.size)
            assertTrue(what, pins.map.isEmpty())
        }
    }

    @Test
    fun `a server that never answers does not hold the connection for long`() {
        confirmation = asking(timeoutMillis = 1500)
        answer = { _, _ -> MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE) }
        assertFalse(fetch())
        assertEquals(Kind.FIRST_CONTACT, question.open.value?.kind)
        assertTrue(pins.map.isEmpty())
    }

    @Test
    fun `a proof for another port of the same host does not count`() {
        answer = { _, nonce -> proof(nonce, port = 1) }
        assertFalse(fetch())
        assertEquals(Kind.FIRST_CONTACT, question.open.value?.kind)
    }

    @Test
    fun `a redirect is not followed`() {
        answer = { _, _ -> MockResponse().setResponseCode(307).setHeader("Location", "/brick/api/v2/elsewhere") }
        assertFalse(fetch())
        assertEquals(listOf("/brick/api/v2/auth/server-proof"), seen.map { it.path })
        assertEquals(Kind.FIRST_CONTACT, question.open.value?.kind)
    }

    @Test
    fun `after a failure the server is asked again only later, then the dialog closes by itself`() {
        answer = { _, _ -> MockResponse().setResponseCode(503) }
        repeat(3) { assertFalse(fetch()) }
        assertEquals("every request asked again", 1, asked())
        now += TimeUnit.SECONDS.toMillis(59)
        assertFalse(fetch())
        assertEquals(1, asked())
        answer = { _, nonce -> proof(nonce) }
        now += TimeUnit.SECONDS.toMillis(1)
        assertTrue(fetch())
        assertNull(question.open.value)
    }

    @Test
    fun `a new sign-in is not held up by the old one's failure`() {
        answer = { _, _ -> MockResponse().setResponseCode(503) }
        assertFalse(fetch())
        device.authTokenState.value = "cd".repeat(32)
        assertFalse(fetch())
        assertEquals(2, asked())
    }

    @Test
    fun `without a sign-in for this server nothing is asked`() {
        fun none(what: String) {
            assertFalse(what, fetch())
            assertEquals(what, Kind.FIRST_CONTACT, question.open.value?.kind)
            assertEquals("$what: nothing goes out", 0, seen.size)
            question.discard()
        }
        device.authTokenState.value = ""
        none("signed out")
        device.authTokenState.value = token
        device.tokenOriginState.value = "https://former.example:443"
        none("the token belongs to another server")
        device.tokenOriginState.value = null
        none("the token is bound to no server")
        device.tokenOriginState.value = "https://${key()}"
        device.pairingTargetState.value = server.url("/brick").toString()
        none("during a pairing")
    }

    @Test
    fun `locked, there is neither a request nor a question`() {
        device.authTokenState.value = TokenStore.TOKEN_WIPED
        assertFalse(fetch())
        assertEquals(0, seen.size)
        assertNull(question.open.value)
        device.authTokenState.value = token
        assertTrue("unlocked, the next request is proven", fetch())
    }
}
