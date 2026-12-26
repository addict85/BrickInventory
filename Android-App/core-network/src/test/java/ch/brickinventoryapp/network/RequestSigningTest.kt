package ch.brickinventoryapp.network

import ch.brickinventoryapp.model.trust.RequestSigner
import ch.brickinventoryapp.model.trust.SigningFailed
import ch.brickinventoryapp.network.di.AccessState
import ch.brickinventoryapp.network.di.ServerGuard
import ch.brickinventoryapp.network.util.NetworkPolicy
import ch.brickinventoryapp.network.util.ProofOrigin
import ch.brickinventoryapp.network.util.ServerClock
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okio.BufferedSink
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Base64
import java.util.Date
import java.util.concurrent.TimeUnit
import kotlin.math.abs

/**
 * The request proof of a device-bound token (server: src/devices/requestProof.ts), checked the way the server
 * checks it: the signature over method, path, time, nonce, the digest of the bytes that really arrived and the
 * token, verified with the public key.
 *
 * Counter-checks (each measured red once):
 *   A  send() signs once before the redirect loop and sends each hop with that proof → red "after a redirect
 *      the proof names the new path" (the signature names the first path)
 *   B  target() keeps the base path → red "below a base path the proxy strips"
 *   C  the body digest over empty bytes instead of the body → red "the digest is over the bytes sent" (JSON and
 *      multipart)
 *   D  send() without RequestProof.buffered() → red "a one-shot body is written once" (the body is written twice)
 *   E  clock.observe() removed → red "a refused proof is retried once with the server's clock"
 *   F  the retry in proceedSigned() removed → red in the same test (401 reaches the caller, session ends)
 *   G  in signed() the token check removed (signing without Authorization) → red "no token, no proof"
 *   H  the Content-Type line left out of the signed text → red in every test that verifies a proof (the server's
 *      version 2 message ends with it); `v=2` left out of the header → red there too (read as version 1)
 *   I  contentType() without lowercase() → red "the content type is signed as the server reads it"
 *   J  buffered() copies every body again (the isOneShot() check removed) → red "a body that can be written again
 *      is hashed while written, never copied" (another body instance reaches the network)
 *   K  (not measured) proceedSigned() sending the request unsigned on SigningFailed → red "a key that
 *      cannot sign never sends unsigned" (a request reaches the server); keyLost() with 200 → red there too
 *      (no session end)
 *   L  (20.12.2026) reportRejection() without the `imageProof` exception → red "a refused proof on an image does not
 *      end the session" (expired 1 instead of 0); the exception also for the API client → red there too
 *   M  (26.12.2026) proceedSigned() signing the refused origin again → red “a refused origin goes back to version 2 …”
 *   N  (26.12.2026) ProofOrigin.matching() returning the origin for any address → red “version 3 signs …” and “the
 *      origin is compared …”
 */
class RequestSigningTest {

    private val server = MockWebServer().apply { start() }
    private val keys = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
    private var keyPresent = true
    private var keyBroken: SigningFailed? = null
    private val signer = RequestSigner { message ->
        keyBroken?.let { throw it }
        if (keyPresent) {
            Signature.getInstance("SHA256withECDSA").run {
                initSign(keys.private)
                update(message)
                sign()
            }
        } else {
            null
        }
    }
    private var expired = 0
    private var basePath = ""

    private val situation = object : AccessState {
        override fun serverUrl() = server.url(basePath.ifEmpty { "/" }).toString().trimEnd('/')
        override fun token() = "geheimes-token"
        override fun tokenOrigin(): String? = NetworkPolicy.origin(serverUrl())
        override fun generation() = 0L
    }

    private fun client(clock: ServerClock = ServerClock(), api: Boolean = true, origin: ProofOrigin = ProofOrigin()) = OkHttpClient.Builder()
        .addInterceptor(
            ServerGuard(
                situation,
                api,
                development = true,
                sessionExpired = { expired++ },
                signer = signer,
                clock = clock,
                proofOrigin = origin
            )
        )
        .followRedirects(false).followSslRedirects(false)
        .readTimeout(2, TimeUnit.SECONDS).build()

    @After
    fun tearDown() = server.shutdown()

    private fun execute(request: Request, c: OkHttpClient = client()): Int = c.newCall(request).execute().use { it.code }

    private fun sha256(b: ByteArray) = MessageDigest.getInstance("SHA-256").digest(b)

    private class Proof(val v: String?, val ts: Long, val nonce: String, val body: String, val sig: String)

    private fun proofOf(r: RecordedRequest): Proof? = r.getHeader("X-Request-Proof")?.let { raw ->
        val f = raw.split(';').associate { it.substringBefore('=') to it.substringAfter('=') }
        Proof(f["v"], f.getValue("ts").toLong(), f.getValue("nonce"), f.getValue("body"), f.getValue("sig"))
    }

    /** The server's message (version 2, or 3 with its own [origin]), with [contentType] as it reads the header. */
    private fun message(r: RecordedRequest, p: Proof, target: String, contentType: String, origin: String? = null): String {
        val token = r.getHeader("Authorization")!!.removePrefix("Bearer ")
        val hex = sha256(token.toByteArray()).joinToString("") { "%02x".format(it) }
        val version = if (origin == null) 2 else 3
        return listOfNotNull("BrickInventory-Request/$version", r.method, target, p.ts, p.nonce, p.body, hex, contentType, origin)
            .joinToString("\n")
    }

    private fun verifies(message: String, p: Proof) = Signature.getInstance("SHA256withECDSA").run {
        initVerify(keys.public)
        update(message.toByteArray())
        verify(Base64.getDecoder().decode(p.sig))
    }

    /** As the server: the signature must fit the request it received, byte for byte, Content-Type included. */
    private fun assertValid(r: RecordedRequest, target: String = r.path!!, origin: String? = null): Proof {
        val p = proofOf(r) ?: throw AssertionError("no proof on ${r.path}")
        assertEquals("the version in the header", if (origin == null) "2" else "3", p.v)
        val received = r.body.readByteArray()
        assertEquals("body digest", Base64.getUrlEncoder().withoutPadding().encodeToString(sha256(received)), p.body)
        val message = message(r, p, target, r.getHeader("Content-Type").orEmpty().trim().lowercase(), origin)
        assertTrue("signature over $message", verifies(message, p))
        return p
    }

    @Test
    fun `a key that cannot sign never sends unsigned, a lost one ends the session`() {
        keyBroken = SigningFailed(permanent = true, java.security.InvalidKeyException("invalidated"))
        assertEquals(401, execute(Request.Builder().url(server.url("/api/v2/sets")).build()))
        assertEquals("the session ends: sign in with a new key", 1, expired)
        keyBroken = SigningFailed(permanent = false, java.security.ProviderException("busy"))
        val busy = runCatching { execute(Request.Builder().url(server.url("/api/v2/sets")).build()) }
        assertTrue("a busy Keystore fails like a lost connection", busy.exceptionOrNull() is java.io.IOException)
        assertEquals("only the lost key ended the session", 1, expired)
        assertEquals("nothing reached the server", 0, server.requestCount)
    }

    @Test
    fun `a request with the token carries a valid proof`() {
        server.enqueue(MockResponse().setBody("{}"))
        assertEquals(200, execute(Request.Builder().url(server.url("/api/v2/sets?q=a%20b&page=2")).build()))
        val p = assertValid(server.takeRequest())
        assertTrue("time near now", abs(p.ts - System.currentTimeMillis() / 1000) < 5)
    }

    @Test
    fun `the digest is over the bytes sent`() {
        server.enqueue(MockResponse().setBody("{}"))
        server.enqueue(MockResponse().setBody("{}"))
        val json = """{"name":"Signiert"}""".toRequestBody("application/json".toMediaType())
        execute(Request.Builder().url(server.url("/api/v2/storage/locations")).post(json).build())
        assertValid(server.takeRequest())
        val form = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("file", "a.csv", "set_number\n75192-1".toRequestBody("text/csv".toMediaType()))
            .build()
        execute(Request.Builder().url(server.url("/api/v2/wanted/import/csv")).post(form).build())
        assertValid(server.takeRequest())
    }

    @Test
    fun `the content type is signed as the server reads it, another type breaks the proof`() {
        server.enqueue(MockResponse().setBody("{}"))
        server.enqueue(MockResponse().setBody("{}"))
        val json = """{"name":"Signiert"}""".toRequestBody("Application/JSON; Charset=UTF-8".toMediaType())
        execute(Request.Builder().url(server.url("/api/v2/storage/locations")).post(json).build())
        val r = server.takeRequest()
        val p = assertValid(r)
        assertTrue(
            "the same bytes as form data do not verify",
            !verifies(message(r, p, r.path!!, "application/x-www-form-urlencoded"), p),
        )
        execute(Request.Builder().url(server.url("/api/v2/sets")).build())
        val get = server.takeRequest()
        assertNull("a GET has no Content-Type", get.getHeader("Content-Type"))
        assertTrue("its last line is empty", verifies(message(get, proofOf(get)!!, get.path!!, ""), proofOf(get)!!))
    }

    @Test
    fun `a one-shot body is written once`() {
        server.enqueue(MockResponse().setBody("{}"))
        var writes = 0
        val once = object : RequestBody() {
            override fun contentType(): MediaType = "application/json".toMediaType()
            override fun isOneShot() = true
            override fun writeTo(sink: BufferedSink) {
                check(++writes == 1) { "written twice" }
                sink.writeUtf8("{}")
            }
        }
        assertEquals(200, execute(Request.Builder().url(server.url("/api/v2/x")).post(once).build()))
        assertValid(server.takeRequest())
    }

    @Test
    fun `a body that can be written again is hashed while written, never copied`() {
        server.enqueue(MockResponse().setBody("{}"))
        val chunk = ByteArray(64 * 1024) { it.toByte() }
        val large = object : RequestBody() {
            override fun contentType(): MediaType = "application/pdf".toMediaType()
            override fun contentLength() = chunk.size * 64L
            override fun writeTo(sink: BufferedSink) = repeat(64) { sink.write(chunk) }
        }
        var sent: RequestBody? = null
        val c = client().newBuilder().addNetworkInterceptor { chain -> chain.proceed(chain.request().also { sent = it.body }) }.build()
        assertEquals(200, execute(Request.Builder().url(server.url("/api/v2/sets/1/files")).post(large).build(), c))
        assertTrue("the caller's body goes out as it is", sent === large)
        assertValid(server.takeRequest())
    }

    @Test
    fun `after a redirect the proof names the new path`() {
        server.enqueue(MockResponse().setResponseCode(307).setHeader("Location", "/api/v2/there"))
        server.enqueue(MockResponse().setBody("{}"))
        assertEquals(200, execute(Request.Builder().url(server.url("/api/v2/here")).post("{}".toRequestBody()).build()))
        val first = assertValid(server.takeRequest())
        val there = server.takeRequest()
        assertEquals("/api/v2/there", there.path)
        val second = assertValid(there)
        assertNotEquals("a fresh nonce per hop", first.nonce, second.nonce)
    }

    @Test
    fun `below a base path the proxy strips`() {
        basePath = "/brick"
        server.enqueue(MockResponse().setBody("{}"))
        execute(Request.Builder().url(server.url("/brick/api/v2/sets")).build())
        val r = server.takeRequest()
        assertEquals("/brick/api/v2/sets", r.path)
        assertValid(r, target = "/api/v2/sets")
    }

    @Test
    fun `no token, no proof`() {
        server.enqueue(MockResponse().setBody("{}"))
        val other = MockWebServer().apply { start() }
        try {
            other.enqueue(MockResponse().setBody("{}"))
            execute(Request.Builder().url(other.url("/fremd")).build())
            assertNull("a foreign host gets neither token nor proof", other.takeRequest().getHeader("X-Request-Proof"))
        } finally {
            other.shutdown()
        }
        keyPresent = false
        execute(Request.Builder().url(server.url("/api/v2/sets")).build())
        val r = server.takeRequest()
        assertEquals("Bearer geheimes-token", r.getHeader("Authorization"))
        assertNull("without a key the request goes unsigned", r.getHeader("X-Request-Proof"))
    }

    @Test
    fun `a refused proof is retried once with the server's clock`() {
        val ahead = Date(System.currentTimeMillis() + 10 * 60 * 1000)
        val httpDate = DateTimeFormatter.RFC_1123_DATE_TIME.format(ahead.toInstant().atZone(ZoneOffset.UTC))
        val refused = MockResponse().setResponseCode(401).setHeader("Date", httpDate)
            .setBody("""{"success":false,"code":"request_proof_invalid","error":"x"}""")
        server.enqueue(refused)
        server.enqueue(MockResponse().setBody("{}"))
        assertEquals(200, execute(Request.Builder().url(server.url("/api/v2/sets")).build()))
        val first = assertValid(server.takeRequest())
        val second = assertValid(server.takeRequest())
        assertTrue("second proof on the server's time", abs(second.ts - ahead.time / 1000) < 5)
        assertNotEquals(first.nonce, second.nonce)
        assertEquals("the session stays", 0, expired)

        server.enqueue(refused)
        server.enqueue(refused)
        assertEquals("only once", 401, execute(Request.Builder().url(server.url("/api/v2/sets")).build()))
        assertEquals(1, expired)
    }

    /** The server's own name for the address the tests use, as `new URL(…).origin` writes it. */
    private val own get() = "http://${server.hostName}:${server.port}"

    @Test
    fun `version 3 signs the server's origin, only while the server names the address in use`() {
        val origin = ProofOrigin()
        val c = client(origin = origin)
        fun sent(): RecordedRequest {
            server.enqueue(MockResponse().setBody("{}"))
            assertEquals(200, execute(Request.Builder().url(server.url("/api/v2/sets?q=1")).build(), c))
            return server.takeRequest()
        }
        assertValid(sent())
        origin.announced(own)
        assertValid(sent(), origin = own)
        for (other in listOf("https://brick.example.ch", "https://${server.hostName}:${server.port}", "", null)) {
            origin.announced(other)
            assertValid(sent())
        }
    }

    @Test
    fun `a refused origin goes back to version 2, and stays there until it is named again`() {
        val origin = ProofOrigin().apply { announced(own) }
        val c = client(origin = origin)
        fun sets() = Request.Builder().url(server.url("/api/v2/sets")).build()
        server.enqueue(MockResponse().setResponseCode(401).setBody("""{"success":false,"code":"request_proof_invalid"}"""))
        repeat(2) { server.enqueue(MockResponse().setBody("{}")) }
        assertEquals("the caller notices nothing", 200, execute(sets(), c))
        assertValid(server.takeRequest(), origin = own)
        assertValid(server.takeRequest())
        execute(sets(), c)
        assertValid(server.takeRequest())
        assertEquals("the session stays", 0, expired)

        origin.announced(own)
        server.enqueue(MockResponse().setBody("{}"))
        execute(sets(), c)
        assertValid(server.takeRequest(), origin = own)
    }

    @Test
    fun `the origin is compared as the server writes it, without the scheme's own port`() {
        val origin = ProofOrigin().apply { announced("https://brick.example.ch") }
        assertEquals("https://brick.example.ch", origin.matching("https://Brick.example.ch:443/api".toHttpUrl()))
        assertNull(origin.matching("https://brick.example.ch:8443/api".toHttpUrl()))
        origin.announced("https://[fd00::1]:8443")
        assertEquals("https://[fd00::1]:8443", origin.matching("https://[fd00::1]:8443/".toHttpUrl()))
    }

    @Test
    fun `a refused proof on an image does not end the session`() {
        val refused = """{"success":false,"code":"request_proof_invalid"}"""
        repeat(2) { server.enqueue(MockResponse().setResponseCode(401).setBody(refused)) }
        val image = Request.Builder().url(server.url("/api/v2/img-proxy?url=https%3A%2F%2Fcdn.example%2Fa.jpg")).build()
        assertEquals(401, execute(image, client(api = false)))
        assertEquals("an image alone signs nobody out", 0, expired)

        repeat(2) { server.enqueue(MockResponse().setResponseCode(401).setBody(refused)) }
        assertEquals(401, execute(Request.Builder().url(server.url("/api/v2/sets")).build()))
        assertEquals("the API client still ends the session", 1, expired)
    }
}
