package ch.brickinventoryapp.dataremote

import ch.brickinventoryapp.dataremote.account.StepBindingImpl
import ch.brickinventoryapp.dataremote.api.DeviceApi
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.dataremote.testing.completingConverter
import ch.brickinventoryapp.model.step.KeyNonce
import ch.brickinventoryapp.model.step.StepAction
import ch.brickinventoryapp.model.step.StepResponse
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.Retrofit
import java.util.Base64

/**
 * The binding of the step protection to the server: every refusal, even a 404, and
 * a network error stop the step; only a step without action at the server
 * stays on the device. The signature goes as Base64.
 *
 * Counter-checks (only measurable in CI, locally the Android SDK is missing):
 *   A  in challenge() every refusal and every network error as NotBound → expected
 *      red “a refusal of the server stops” and “without network no fallback …”;
 *   C  in challenge() a 404 again as NotBound (the former fallback) →
 *      expected red “a 404 on the challenge stops”;
 *   B  in depositChain() the certificates encoded with the URL alphabet →
 *      expected red “the chain goes to the server as Base64 per certificate …”;
 *   D  (03.12.2026) in challenge() the branch for `device_key_missing` deleted → red
 *      “a missing key at the server has its own answer”; the branch for every
 *      code → red “a refusal of the server stops”
 *   E  (05.12.2026) bindingMessage() always passes the server's sentence on → red
 *      “too late or already bound brings no sentence”
 *   F  again() without the second attempt → red “a broken connection gets a second attempt”
 *   G  again() repeating after an answer too → red “an answer is never asked for twice”
 *   H  the branch for `repeated` deleted → red “a used-up challenge after a repeat blames no signature”
 */
class StepBindingTest {

    private val server = MockWebServer().apply { start() }
    private val api = Retrofit.Builder().baseUrl(server.url("/"))
        .addConverterFactory(completingConverter())
        .build().create(DeviceApi::class.java)
    private val binding = StepBindingImpl(api)

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun `the server's challenge arrives with its message`() = runBlocking {
        server.enqueue(
            TestApi.response(
                """{"success":true,"challenge":"c1","message":"BrickInventory-Schritt/1\ngutschein\nc1","valid_until":"2026-11-09T12:00:00Z"}"""
            )
        )
        val c = binding.challenge(StepAction.VOUCHER)
        assertEquals(StepResponse.Challenge("c1", "BrickInventory-Schritt/1\ngutschein\nc1"), c)
        val request = server.takeRequest()
        assertEquals("/api/v2/device/step/challenge", request.path)
        assertEquals("""{"action":"voucher"}""", request.body.readUtf8())
    }

    @Test
    fun `a refusal of the server stops`() = runBlocking {
        server.enqueue(TestApi.response("""{"success":false,"code":"password_change_required","error":"Bitte neu anmelden."}""", 403))
        assertEquals(StepResponse.Rejected("Bitte neu anmelden."), binding.challenge(StepAction.ADMIN))
    }

    @Test
    fun `a missing key at the server has its own answer`() = runBlocking {
        server.enqueue(TestApi.response("""{"success":false,"code":"device_key_missing","error":"Bitte neu anmelden."}""", 403))
        assertEquals(StepResponse.NoKey("Bitte neu anmelden."), binding.challenge(StepAction.VOUCHER))
    }

    @Test
    fun `a 404 on the challenge stops`() = runBlocking {
        server.enqueue(TestApi.response("""{"success":false,"code":"api_pfad_unbekannt","error":"x"}""", 404))
        assertEquals(StepResponse.Rejected("x"), binding.challenge(StepAction.VOUCHER))
        assertEquals(StepResponse.NotBound, binding.challenge(StepAction.LOCAL))
        assertEquals(1, server.requestCount)
    }

    @Test
    fun `without network no fallback to the check on the device`() = runBlocking {
        server.shutdown()
        assertTrue(binding.challenge(StepAction.VOUCHER) is StepResponse.Rejected)
    }

    @Test
    fun `the signature goes to the server as Base64`() = runBlocking {
        server.enqueue(TestApi.response("""{"success":true,"action":"voucher","valid_until":"2026-11-09T12:05:00Z"}"""))
        assertEquals(StepResponse.Free, binding.release("c1", byteArrayOf(1, 2, 3)))
        val body = server.takeRequest().body.readUtf8()
        assertEquals("""{"challenge":"c1","signature":"${Base64.getEncoder().encodeToString(byteArrayOf(1, 2, 3))}"}""", body)
        server.enqueue(TestApi.response("""{"success":false,"code":"step_signature_invalid","error":"abgelehnt"}""", 400))
        assertEquals(StepResponse.Rejected("abgelehnt"), binding.release("c2", byteArrayOf(4)))
    }

    @Test
    fun `a broken connection gets a second attempt`() = runBlocking {
        server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST))
        server.enqueue(TestApi.response("""{"success":true,"action":"voucher","valid_until":"2026-11-09T12:05:00Z"}"""))
        assertEquals(StepResponse.Free, binding.release("c1", byteArrayOf(1)))
        assertEquals(2, server.requestCount)
    }

    @Test
    fun `an answer is never asked for twice`() = runBlocking {
        server.enqueue(TestApi.response("", 403))
        assertEquals(StepResponse.Rejected(null), binding.release("c1", byteArrayOf(1)))
        assertEquals(1, server.requestCount)
    }

    @Test
    fun `a used-up challenge after a repeat blames no signature`() = runBlocking {
        server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST))
        server.enqueue(TestApi.response("""{"success":false,"code":"step_signature_invalid","error":"abgelehnt"}""", 400))
        assertEquals(StepResponse.Rejected(null), binding.release("c1", byteArrayOf(1)))
    }

    @Test
    fun `the nonce arrives, a 404 and a refusal bring their sentence`() = runBlocking {
        server.enqueue(TestApi.response("""{"success":true,"nonce":"ab_-"}"""))
        assertEquals(KeyNonce.Nonce("ab_-"), binding.keyNonce())
        assertEquals("/api/v2/device/key/nonce", server.takeRequest().path)
        server.enqueue(TestApi.response("""{"success":false,"code":"api_pfad_unbekannt","error":"x"}""", 404))
        assertEquals(KeyNonce.Rejected("x"), binding.keyNonce())
        server.enqueue(TestApi.response("""{"success":false,"code":"password_change_required","error":"Bitte neu anmelden."}""", 403))
        assertEquals(KeyNonce.Rejected("Bitte neu anmelden."), binding.keyNonce())
    }

    @Test
    fun `too late or already bound brings no sentence`() = runBlocking {
        val late = """{"success":false,"code":"device_key_deadline","error":"Ein Geräteschlüssel lässt sich nur gleich nach der Anmeldung hinterlegen. Bitte neu anmelden."}"""
        server.enqueue(TestApi.response(late, 403))
        assertEquals(KeyNonce.Rejected(null), binding.keyNonce())
        server.enqueue(TestApi.response(late, 403))
        assertEquals(StepResponse.Rejected(null), binding.depositChain(listOf(byteArrayOf(1))))
        server.enqueue(TestApi.response("""{"success":false,"code":"device_key_exists","error":"Bitte neu anmelden."}""", 409))
        assertEquals(StepResponse.Rejected(null), binding.depositChain(listOf(byteArrayOf(1))))
    }

    @Test
    fun `the chain goes to the server as Base64 per certificate`() = runBlocking {
        server.enqueue(TestApi.response("""{"success":true}"""))
        val chain = listOf(byteArrayOf(-5, -1), byteArrayOf(3))
        assertEquals(StepResponse.Free, binding.depositChain(chain))
        val request = server.takeRequest()
        assertEquals("/api/v2/device/key", request.path)
        assertEquals("""{"chain":["+/8=","Aw=="]}""", request.body.readUtf8())
        server.enqueue(TestApi.response("""{"success":false,"code":"device_key_attestation","error":"nicht bestätigt"}""", 400))
        assertEquals(StepResponse.Rejected("nicht bestätigt"), binding.depositChain(chain))
        server.shutdown()
        assertEquals("A network error is no notification", StepResponse.Rejected(null), binding.depositChain(chain))
    }
}
