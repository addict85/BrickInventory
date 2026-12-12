package ch.brickinventoryapp.data

import ch.brickinventoryapp.data.account.RequestBindingImpl
import ch.brickinventoryapp.data.api.DeviceApi
import ch.brickinventoryapp.data.testing.TestApi
import ch.brickinventoryapp.data.testing.completingConverter
import ch.brickinventoryapp.security.RequestKeyStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.Retrofit
import java.util.Base64
import java.util.concurrent.TimeUnit

/**
 * After signing in the access is bound to the request key: the server's nonce becomes the attestation challenge,
 * the chain goes out with purpose "request". A failure keeps the key: the server ignores proofs of an unbound access.
 *
 * Counter-checks (each measured red once):
 *   A  `purpose` not sent → red "the chain goes out as the request key" (the server would bind the step key)
 *   B  the nonce passed undecoded (as text bytes) → red in the same test (challenge differs)
 *   C  a chain of one certificate deposited anyway → red "without attestation nothing goes to the server"
 *   D  key.discard() on a refusal → red "a refusal keeps the key"
 */
class RequestKeyBindingTest {

    private val server = MockWebServer().apply { start() }
    private val api = Retrofit.Builder().baseUrl(server.url("/"))
        .addConverterFactory(completingConverter())
        .build().create(DeviceApi::class.java)

    private class FakeKey(val chain: List<ByteArray>) : RequestKeyStore {
        var challenge: ByteArray? = null
        var discarded = 0
        override fun sign(message: ByteArray): ByteArray? = null
        override fun createWithAttestation(challenge: ByteArray): List<ByteArray> = chain.also { this.challenge = challenge }
        override fun discard() {
            discarded++
        }
    }

    private fun binding(key: FakeKey) =
        RequestBindingImpl(api, key, CoroutineScope(Dispatchers.Unconfined), Dispatchers.Unconfined)

    private val nonce = byteArrayOf(1, 2, 3, -4, -5)
    private fun nonceResponse() =
        TestApi.response("""{"success":true,"nonce":"${Base64.getUrlEncoder().withoutPadding().encodeToString(nonce)}"}""")

    @After
    fun tearDown() = server.shutdown()

    @Test
    fun `the chain goes out as the request key`() = runBlocking {
        val key = FakeKey(listOf(byteArrayOf(10, 11), byteArrayOf(12)))
        server.enqueue(nonceResponse())
        server.enqueue(TestApi.response("""{"success":true}"""))
        assertTrue(binding(key).bind())
        assertArrayEquals("the nonce's bytes are the challenge", nonce, key.challenge)
        assertEquals("/api/v2/device/key/nonce", server.takeRequest().path)
        val deposit = server.takeRequest()
        assertEquals("/api/v2/device/key", deposit.path)
        val body = JSONObject(deposit.body.readUtf8())
        assertEquals("request", body.getString("purpose"))
        assertEquals("Cgs=", body.getJSONArray("chain").getString(0))
        assertEquals(Base64.getEncoder().encodeToString(byteArrayOf(12)), body.getJSONArray("chain").getString(1))
    }

    @Test
    fun `without attestation nothing goes to the server`() = runBlocking {
        server.enqueue(nonceResponse())
        assertFalse(binding(FakeKey(listOf(byteArrayOf(1)))).bind())
        server.takeRequest()
        assertEquals("no deposit", null, server.takeRequest(200, TimeUnit.MILLISECONDS))
    }

    @Test
    fun `a refusal keeps the key`() = runBlocking {
        val key = FakeKey(listOf(byteArrayOf(1), byteArrayOf(2)))
        server.enqueue(nonceResponse())
        server.enqueue(TestApi.response("""{"success":false,"code":"device_key_deadline","error":"zu spät"}""", 403))
        assertFalse(binding(key).bind())
        assertEquals(0, key.discarded)
    }
}
