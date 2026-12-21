package ch.brickinventoryapp.datashare

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedSetsQuery
import ch.brickinventoryapp.dataremote.testing.ShareTls
import ch.brickinventoryapp.dataremote.testing.ShareTls.CADDY_ROOT
import ch.brickinventoryapp.dataremote.testing.ShareTls.trusting
import ch.brickinventoryapp.datashare.testing.NO_ACCOUNT
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.trust.RequestSigner
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.security.GuestKeys
import ch.brickinventoryapp.security.TokenEncryption
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import java.util.concurrent.TimeUnit

/**
 * A received share bound to its own device key (server: share_sessions.request_key, src/shares/guest.ts): the
 * confirmation names the public key, every later request of that share carries a proof the server verifies with
 * it; a failed confirmation and a removed share leave no key behind.
 *
 * Counter-checks (17.12.2026, not yet run):
 *   A  confirm() without requestKey in ShareConfirmRequest → red "the confirmation names the key …" (no request_key)
 *   B  ShareRepositoryImpl without setting clients.signerFor → red "… and every request carries its proof" (no header)
 *   C  confirm() keeping the key after a refused code → red "a refused code leaves no key" (one key left)
 *   D  remove() without keys.discard → red "a removed share takes its key along"
 *   E  the record without keyId (`publicKey?.let { keyId }` → null) → red "… every request carries its proof"
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class GuestBindingTest {

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val server = MockWebServer()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val lockWipe = LockWipe()
    private val vault = object : TokenEncryption {
        override fun encrypt(plaintext: String) = "v1:" + Base64.getEncoder().encodeToString(plaintext.reversed().toByteArray())
        override fun decrypt(saved: String) = String(Base64.getDecoder().decode(saved.removePrefix("v1:"))).reversed()
    }

    /** Software keys as the Keystore would hold them, by id. */
    private val keys = object : GuestKeys {
        val held = mutableMapOf<String, KeyPair>()
        override fun create(id: String): ByteArray? =
            KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
                .also { held[id] = it }.public.encoded

        override fun signer(id: String) = RequestSigner { message ->
            held[id]?.let { pair ->
                Signature.getInstance("SHA256withECDSA").run {
                    initSign(pair.private)
                    update(message)
                    sign()
                }
            }
        }

        override fun discard(id: String) {
            held.remove(id)
        }
    }

    private fun repository() = ShareRepositoryImpl(
        GuestShareStore(ctx, vault, BrickJson, lockWipe),
        ShareClients({ trusting(CADDY_ROOT) }, BrickJson),
        Dispatchers.IO,
        scope,
        lockWipe,
        keys,
        NO_ACCOUNT,
    )

    @After
    fun tearDown() {
        server.shutdown()
        scope.cancel()
    }

    private fun start(vararg bodies: Pair<Int, String>) {
        server.useHttps(ShareTls.serverSockets(), false)
        for ((status, body) in bodies) server.enqueue(MockResponse().setResponseCode(status).setBody(body))
        server.start()
    }

    private fun host() = "localhost:${server.port}"
    private fun next(): RecordedRequest = server.takeRequest(1, TimeUnit.SECONDS)!!
    private fun sha256(b: ByteArray) = MessageDigest.getInstance("SHA-256").digest(b)

    @Test
    fun `the confirmation names the key, and every request carries its proof`() = runBlocking {
        start(200 to SENT, 200 to CONFIRMED, 200 to SETS)
        val repo = repository()
        assertEquals(ShareResult.Ok(Unit), repo.requestCode(host(), null, LINK))
        val id = (repo.confirm(host(), null, LINK, "12345678") as ShareResult.Ok).value.id
        next()
        val confirm = Json.parseToJsonElement(next().body.readUtf8()).jsonObject
        val sent = Base64.getDecoder().decode(confirm.getValue("request_key").jsonPrimitive.content)
        val pair = keys.held.values.single()
        assertTrue("the public half of the share's key", sent.contentEquals(pair.public.encoded))

        assertTrue(SharedContentImpl(repo).sets(id, SharedSetsQuery(), 1) is ShareResult.Ok)
        val r = next()
        val f = r.getHeader("X-Request-Proof")!!.split(';').associate { it.substringBefore('=') to it.substringAfter('=') }
        val digest = sha256(GUEST.toByteArray()).joinToString("") { "%02x".format(it) }
        val message = listOf("BrickInventory-Request/2", "GET", r.path, f["ts"], f["nonce"], f["body"], digest, "").joinToString("\n")
        val holds = Signature.getInstance("SHA256withECDSA").run {
            initVerify(pair.public)
            update(message.toByteArray())
            verify(Base64.getDecoder().decode(f["sig"]))
        }
        assertTrue("the server verifies the proof with the key it got", holds)
    }

    @Test
    fun `a refused code leaves no key, a removed share takes its key along`() = runBlocking {
        start(200 to SENT, 400 to CODE_INVALID, 200 to CONFIRMED, 200 to LOGGED_OUT)
        val repo = repository()
        repo.requestCode(host(), null, LINK)
        assertEquals(ShareResult.CodeInvalid, repo.confirm(host(), null, LINK, "00000000"))
        assertTrue("a refused code leaves no key", keys.held.isEmpty())
        val id = (repo.confirm(host(), null, LINK, "12345678") as ShareResult.Ok).value.id
        assertEquals(1, keys.held.size)
        repo.remove(id)
        assertTrue("a removed share takes its key along", keys.held.isEmpty())
        assertEquals("open, refused code, confirmation, logout", 4, server.requestCount)
    }

    private companion object {
        val LINK = "L".repeat(43)
        const val GUEST = "guest-token-0123456789"
        const val SENT = """{"success":true,"sent":true}"""
        const val SHARE = """{"owner_name":"Anna","views":["sets"],"show_purchase_prices":false,"expires_at":"2027-03-12T10:00:00Z"}"""
        val CONFIRMED = """{"success":true,"share":$SHARE,"guest_token":"$GUEST"}"""
        const val CODE_INVALID = """{"success":false,"code":"share_code_invalid","error":"falsch"}"""
        const val LOGGED_OUT = """{"success":true}"""
        const val SETS = """{"success":true,"total":0,"currency":"CHF","themes":[],"sets":[]}"""
    }
}
