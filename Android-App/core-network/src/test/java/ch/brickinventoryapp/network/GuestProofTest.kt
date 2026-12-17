package ch.brickinventoryapp.network

import ch.brickinventoryapp.network.util.GuestProof
import ch.brickinventoryapp.network.util.RequestSigner
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import java.util.concurrent.TimeUnit

/**
 * A share's guest requests signed with the share's own key (server: requireProof in Web-App/src/shares/guest.ts):
 * the same message as an app token's, with the guest token's digest, only where a key exists for that token.
 *
 * Counter-checks (17.12.2026, not yet run):
 *   A  RequestProof.signed() hashing the whole header ("Share …") instead of the token → red "a guest request with
 *      a key carries a valid proof" (the signature names another digest)
 *   B  GuestProof without the `startsWith(SHARE)` check (a Bearer token asks the guest keys) → red "an account
 *      token is not the guests' business" (a proof on the Bearer request)
 *   C  GuestProof signing without RequestProof.buffered() → stays green for a GET; covered by RequestSigningTest D
 */
class GuestProofTest {

    private val server = MockWebServer().apply { start() }
    private val keys = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
    private val signer = RequestSigner { message ->
        Signature.getInstance("SHA256withECDSA").run {
            initSign(keys.private)
            update(message)
            sign()
        }
    }

    /** Only GUEST has a key, as a share confirmed by this app; any other token is an older share's. */
    private val client = OkHttpClient.Builder()
        .addInterceptor(GuestProof({ token -> signer.takeIf { token == GUEST } }))
        .readTimeout(2, TimeUnit.SECONDS)
        .build()

    @After
    fun tearDown() = server.shutdown()

    private fun get(path: String, auth: String) {
        server.enqueue(MockResponse().setBody("{}"))
        client.newCall(Request.Builder().url(server.url(path)).header("Authorization", auth).build()).execute().close()
    }

    private fun sha256(b: ByteArray) = MessageDigest.getInstance("SHA-256").digest(b)

    @Test
    fun `a guest request with a key carries a valid proof`() {
        get("/api/v2/share/sets?page=2", "Share $GUEST")
        val r = server.takeRequest()
        val f = r.getHeader("X-Request-Proof")!!.split(';').associate { it.substringBefore('=') to it.substringAfter('=') }
        val digest = sha256(GUEST.toByteArray()).joinToString("") { "%02x".format(it) }
        val message = listOf(
            "BrickInventory-Request/2",
            "GET",
            "/api/v2/share/sets?page=2",
            f["ts"],
            f["nonce"],
            f["body"],
            digest,
            "",
        ).joinToString("\n")
        val holds = Signature.getInstance("SHA256withECDSA").run {
            initVerify(keys.public)
            update(message.toByteArray())
            verify(Base64.getDecoder().decode(f["sig"]))
        }
        assertTrue("the server verifies $message", holds)
        assertEquals("the empty body's digest", Base64.getUrlEncoder().withoutPadding().encodeToString(sha256(ByteArray(0))), f["body"])
    }

    @Test
    fun `a share without a key goes out unsigned, as before`() {
        get("/api/v2/share/info", "Share older-share-token")
        assertNull(server.takeRequest().getHeader("X-Request-Proof"))
    }

    @Test
    fun `an account token is not the guests' business`() {
        get("/api/v2/sets", "Bearer $GUEST")
        assertNull(server.takeRequest().getHeader("X-Request-Proof"))
    }

    private companion object {
        const val GUEST = "Gast-Sitzung-aus-dem-Code-0123456789abcdefgh"
    }
}
