package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.CertificateUnresolved
import ch.brickinventoryapp.model.trust.CertificateUnresolved.Kind
import ch.brickinventoryapp.model.trust.CodeCheck
import ch.brickinventoryapp.model.trust.fingerprintReadable
import ch.brickinventoryapp.model.trust.leafPinKey
import ch.brickinventoryapp.security.testing.PublicTls
import ch.brickinventoryapp.security.testing.PublicTls.Side
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.security.cert.CertificateException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.SSLContext
import javax.net.ssl.X509ExtendedTrustManager
import kotlin.concurrent.thread

/**
 * What [PinTrust] does with the server's answer, over real TLS: proven, the same handshake goes on and the pins are
 * remembered; anything else ends as without asking. The proof itself is [ServerProofTest], the request
 * ServerProofClientTest (core-data-remote).
 *
 * Counter-checks (measured 25.12.2026, patches in test-counterchecks/):
 *   A  Unproven treated like Proven → red “without a proof the dialog opens as before”
 *   B  OtherKey reported as the original question → red “a proof for another key cannot be confirmed”
 *   C  provable ignored (askServerFirst() without it) → red “the server is not asked where a human compares”
 *   D  askServerFirst() without the scanned code → red “a scanned code is not overruled”
 *   E  proveOrAsk() without deciding anew → red “connections that fail together ask once”
 *   F  OneQuestionTrust accepting every chain → red “the request for the proof goes only to the chain in question”
 *   G  Later reported as a question → red “locked, nobody is asked”
 *   H  confirmByProof() leaving the dialog → red “a dialog another connection opened closes”
 */
class ServerConfirmationTest {

    private val server = MockWebServer()
    private val question = CertificateQuestion()
    private val pins = object : PinStore {
        val map = java.util.concurrent.ConcurrentHashMap<String, String>()
        var codeLeaf: String? = null
        var fromCode = false
        override fun pin(key: String) = map[key]
        override fun rememberPin(key: String, fingerprint: String) { map[key] = fingerprint }
        override fun codeLeaf(key: String) = codeLeaf
        override fun fromCode(key: String) = fromCode
    }
    private val asked = AtomicInteger()
    private val root = spkiFingerprint(PublicTls.cert(PublicTls.ROOT))
    private val leaf = spkiFingerprint(Side.OWN.certificate)
    private val old = spkiFingerprint(Side.OTHER.certificate)

    @After
    fun tearDown() = server.shutdown()

    private fun launch(side: Side = Side.OWN) {
        server.useHttps(PublicTls.sockets(side), false)
        repeat(8) { server.enqueue(MockResponse().setBody("ok")) }
        server.start()
    }

    private fun key() = "${server.hostName}:${server.port}"

    private fun trust(
        system: X509ExtendedTrustManager = PublicTls.system(),
        answer: (CertificateUnresolved, X509ExtendedTrustManager) -> ServerAnswer,
    ) = PinTrust(
        PublicTls.system(),
        pins,
        ownServer = ::key,
        question = question,
        foreignHosts = system,
        confirmation = { q, tm ->
            asked.incrementAndGet()
            answer(q, tm)
        },
    )

    private fun fetch(tm: X509ExtendedTrustManager): Boolean {
        val c = OkHttpClient.Builder()
            .sslSocketFactory(SSLContext.getInstance("TLS").apply { init(null, arrayOf(tm), null) }.socketFactory, tm)
            .connectTimeout(5, TimeUnit.SECONDS).readTimeout(5, TimeUnit.SECONDS).build()
        return try {
            c.newCall(Request.Builder().url(server.url("/api/v2/sets")).build()).execute().use { it.isSuccessful }
        } catch (_: IOException) { false }
    }

    @Test
    fun `proven, the first contact goes on without a dialog and remembers both pins`() {
        launch()
        assertTrue(fetch(trust { _, _ -> ServerAnswer.Proven }))
        assertNull(question.open.value)
        assertEquals(mapOf(key() to root, leafPinKey(key()) to leaf), pins.map.toMap())
        assertTrue(fetch(trust { _, _ -> error("asked although the pins apply") }))
        assertEquals(1, asked.get())
    }

    @Test
    fun `a new key and a changed root are proven the same way`() {
        launch()
        pins.map += mapOf(key() to root, leafPinKey(key()) to old)
        assertTrue(fetch(trust { q, _ -> ServerAnswer.Proven.also { assertEquals(Kind.KEY_NEW, q.kind) } }))
        assertEquals(mapOf(key() to root, leafPinKey(key()) to leaf), pins.map.toMap())

        pins.map += mapOf(key() to "former CA", leafPinKey(key()) to old)
        assertTrue(fetch(trust { q, _ -> ServerAnswer.Proven.also { assertEquals(Kind.CHANGED, q.kind) } }))
        assertEquals(mapOf(key() to root, leafPinKey(key()) to leaf), pins.map.toMap())
    }

    @Test
    fun `without a proof the dialog opens as before and nothing goes out`() {
        launch()
        assertFalse(fetch(trust { _, _ -> ServerAnswer.Unproven }))
        assertEquals(Kind.FIRST_CONTACT, question.open.value?.kind)
        assertEquals(root, question.open.value?.fingerprint)
        assertEquals(0, server.requestCount)
        assertTrue(pins.map.isEmpty())
    }

    @Test
    fun `a proof for another key cannot be confirmed by any way`() {
        launch()
        assertFalse(fetch(trust { _, _ -> ServerAnswer.OtherKey(old) }))
        val f = question.open.value!!
        assertEquals(Kind.PROOF_MISMATCH, f.kind)
        assertEquals("the key shown here", leaf, f.fingerprint)
        assertEquals("the key the server proved", old, f.expected)
        assertFalse(question.confirm(pins, fingerprintReadable(f.fingerprint)))
        assertEquals(CodeCheck.DOES_NOT_MATCH, question.confirmByCode(pins, "brickinventory-cert:v1:$leaf"))
        assertEquals(CodeCheck.DOES_NOT_MATCH, question.confirmByLeaf(pins, leaf))
        assertTrue(pins.map.isEmpty())
        assertEquals(0, server.requestCount)
    }

    @Test
    fun `locked, nobody is asked and nothing goes out`() {
        launch()
        assertFalse(fetch(trust { _, _ -> ServerAnswer.Later }))
        assertNull(question.open.value)
        assertEquals(0, server.requestCount)
        assertTrue(pins.map.isEmpty())
    }

    @Test
    fun `the server is not asked where a human compares`() {
        launch()
        // No known CA (the system store knows another root only), at first contact and under a former pin.
        val unknown = PublicTls.system(FOREIGN)
        val tm = PinTrust(
            unknown,
            pins,
            ownServer = ::key,
            question = question,
            foreignHosts = unknown,
            confirmation = { _, _ -> ServerAnswer.Proven.also { asked.incrementAndGet() } },
        )
        assertFalse(fetch(tm))
        assertEquals(Kind.UNKNOWN_CA, question.open.value?.kind)
        question.discard()
        pins.map[key()] = "former CA"
        assertFalse(fetch(tm))
        assertEquals(Kind.CHANGED, question.open.value?.kind)
        question.discard()
        pins.map.clear()
        // Valid only through a user CA.
        assertFalse(fetch(trust(system = unknown) { _, _ -> ServerAnswer.Proven }))
        assertEquals(Kind.USER_CA, question.open.value?.kind)
        assertEquals(0, asked.get())
    }

    @Test
    fun `a scanned code is not overruled by a proof`() {
        launch()
        pins.codeLeaf = leaf
        assertFalse(fetch(trust { _, _ -> ServerAnswer.Proven }))
        assertEquals("the code answers this question itself", Kind.FIRST_CONTACT, question.open.value?.kind)
        question.discard()
        pins.codeLeaf = null
        pins.fromCode = true
        assertFalse(fetch(trust { _, _ -> ServerAnswer.Proven }))
        assertEquals(0, asked.get())
    }

    @Test
    fun `connections that fail together ask once`() {
        launch()
        val tm = trust { _, _ -> ServerAnswer.Proven.also { Thread.sleep(500) } }
        val good = AtomicInteger()
        List(3) { thread { if (fetch(tm)) good.incrementAndGet() } }.forEach { it.join() }
        assertEquals(3, good.get())
        assertEquals(1, asked.get())
    }

    @Test
    fun `a dialog another connection opened closes with the proof`() {
        launch()
        assertFalse(fetch(trust { _, _ -> ServerAnswer.Unproven }))
        assertNotNull(question.open.value)
        assertTrue(fetch(trust { _, _ -> ServerAnswer.Proven }))
        assertNull(question.open.value)

        val foreign = CertificateUnresolved("other.example:443", "x", Kind.UNKNOWN_CA)
        question.report(foreign)
        pins.map.clear()
        assertTrue(fetch(trust { _, _ -> ServerAnswer.Proven }))
        assertEquals("a question about another server stays", foreign, question.open.value)
    }

    @Test
    fun `the request for the proof goes only to the chain in question`() {
        launch()
        // The nested connection as ServerProofClient opens it: to the same server it passes …
        assertTrue(fetch(trust { _, tm -> if (fetch(tm)) ServerAnswer.Proven else ServerAnswer.Unproven }))
        assertEquals("the request for the proof and the one it cleared", 2, server.requestCount)
        // … a chain with another leaf, valid or not, does not, nor one without a host.
        val own = arrayOf(Side.OWN.certificate)
        pins.map.clear()
        fetch(
            trust { q, tm ->
                assertTrue(runCatching { tm.checkServerTrusted(own, "ECDHE_ECDSA") }.exceptionOrNull() is CertificateException)
                assertTrue(runCatching { tm.checkClientTrusted(own, "EC") }.exceptionOrNull() is CertificateException)
                server.useHttps(PublicTls.sockets(Side.OTHER), false)
                assertFalse("another leaf under the same key ${q.key}", fetch(tm))
                ServerAnswer.Unproven
            },
        )
        assertEquals("nothing more went out", 2, server.requestCount)
    }

    private companion object {
        /** A self-signed certificate that issued none of the others (OTHER's leaf stands in as a store entry). */
        val FOREIGN: String = java.util.Base64.getEncoder().encodeToString(Side.OTHER.certificate.encoded)
    }
}
