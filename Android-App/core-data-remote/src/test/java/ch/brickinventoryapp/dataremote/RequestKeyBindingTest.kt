package ch.brickinventoryapp.dataremote

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.contract.AttestationRefusal
import ch.brickinventoryapp.dataapi.session.BindingState
import ch.brickinventoryapp.dataremote.account.BindingJournal
import ch.brickinventoryapp.dataremote.account.BindingSchedule
import ch.brickinventoryapp.dataremote.account.BindingStep
import ch.brickinventoryapp.dataremote.account.RequestBindingImpl
import ch.brickinventoryapp.dataremote.api.DeviceApi
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.dataremote.testing.completingConverter
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.trust.SigningFailed
import ch.brickinventoryapp.security.RequestKeyStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import retrofit2.Retrofit
import java.util.Base64
import java.util.concurrent.TimeUnit

/**
 * After signing in the access is bound to the request key: the server's nonce becomes the attestation challenge,
 * the chain goes out with purpose "request". A failed attempt is retried until the server's ten minutes are over,
 * also after the process died; then the state says so and only a new sign-in helps. A refusal for good ends the
 * attempts at once and keeps its cause.
 *
 * Counter-checks (each measured red once):
 *   A  `purpose` not sent → red "the chain goes out as the request key" (the server would bind the step key)
 *   B  the nonce passed undecoded (as text bytes) → red in the same test (challenge differs)
 *   C  a chain of one certificate held back → red "without attestation the key's own certificate …"
 *   D  key.discard() on a refusal → red "a refusal keeps the key"
 *   E  journal.keepChain() left out → red "a failed first deposit binds later with the same key" (a new nonce and
 *      a second key: a lost answer would have left the bound key replaced)
 *   F  the window check in BindingJournal.state() removed → red "after the window the state is failed"
 *   G  DEVICE_KEY_DEADLINE treated like any other failure → red "a deadline refusal ends the attempts"
 *   H  forget() without journal.clear() → red "sign-out ends the binding"
 *   I  afterSignIn() ignoring the binding at sign-in → red "a key bound at sign-in needs no deposit afterwards"
 *      (the deposit scheduled again); the chain cache dropped → red "a sign-in the server did not bind …" (two keys)
 *   J  the signing probe in usableChain() removed → red "a key that cannot sign is never bound" (the sign-in sends
 *      the chain, the server binds it, and every request after sign-in ends the session)
 *   K  a refusal's `permanent` ignored → red "a refusal for good ends the attempts …" (and tells to sign in again)
 *   L  every refusal taken for good → red "a refusal for now goes on with a new key"
 *   M  an older server's refusal of a single certificate retried → red "an older server that takes no key …"
 *   N  refusedAtSignIn not read in afterSignIn() → red "a key refused for good at sign-in …"
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class RequestKeyBindingTest {

    private val server = MockWebServer().apply { start() }
    private val api = Retrofit.Builder().baseUrl(server.url("/"))
        .addConverterFactory(completingConverter())
        .build().create(DeviceApi::class.java)
    private val prefs = ApplicationProvider.getApplicationContext<Context>()
        .getSharedPreferences("binding-${System.nanoTime()}", Context.MODE_PRIVATE)
    private var now = 1_000_000L

    private class FakeKey(val chain: List<ByteArray>, val signs: Boolean = true) : RequestKeyStore {
        var challenge: ByteArray? = null
        var created = 0
        var discarded = 0
        override fun sign(message: ByteArray): ByteArray? =
            if (signs) byteArrayOf(1) else throw SigningFailed(permanent = true, IllegalStateException("broken key"))
        override fun createWithAttestation(challenge: ByteArray): List<ByteArray> {
            created++
            this.challenge = challenge
            return chain
        }
        override fun discard() {
            discarded++
        }
    }

    private class Schedule : BindingSchedule {
        var started = 0
        var cancelled = 0
        override fun start() {
            started++
        }
        override fun cancel() {
            cancelled++
        }
    }

    private val schedule = Schedule()

    /** A new instance on the same file stands for a new process. */
    private fun binding(key: FakeKey) =
        RequestBindingImpl(api, key, BindingJournal(lazy { prefs }) { now }, schedule, BrickJson, Dispatchers.Unconfined)

    private fun twoCertificates() = FakeKey(listOf(byteArrayOf(10, 11), byteArrayOf(12)))

    private val nonce = byteArrayOf(1, 2, 3, -4, -5)
    private fun nonceResponse() =
        TestApi.response("""{"success":true,"nonce":"${Base64.getUrlEncoder().withoutPadding().encodeToString(nonce)}"}""")

    private fun ok() = TestApi.response("""{"success":true}""")

    @After
    fun tearDown() = server.shutdown()

    @Test
    fun `the chain goes out as the request key`() = runBlocking {
        val key = twoCertificates()
        val b = binding(key).apply { afterSignIn() }
        assertEquals("the attempts are scheduled", 1, schedule.started)
        server.enqueue(nonceResponse())
        server.enqueue(ok())
        assertEquals(BindingStep.DONE, b.attempt())
        assertEquals(BindingState.NONE, b.state())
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
    fun `without attestation the key's own certificate goes to the server, which decides`() = runBlocking {
        val b = binding(FakeKey(listOf(byteArrayOf(10, 11)))).apply { afterSignIn() }
        server.enqueue(nonceResponse())
        server.enqueue(TestApi.response("""{"success":true,"attested":false}"""))
        assertEquals("the operator allows such devices", BindingStep.DONE, b.attempt())
        assertEquals(BindingState.NONE, b.state())
        server.takeRequest()
        val chain = JSONObject(server.takeRequest().body.readUtf8()).getJSONArray("chain")
        assertEquals(listOf("Cgs="), List(chain.length()) { chain.getString(it) })
    }

    private fun refusal(attestation: String) = TestApi.response(
        """{"success":false,"code":"device_key_attestation","error":"nicht angenommen"$attestation}""",
        400
    )

    @Test
    fun `a refusal for good ends the attempts and names its cause`() = runBlocking {
        val causes = mapOf(
            "no_attestation" to BindingState.REFUSED_DEVICE,
            "foreign_app" to BindingState.REFUSED_APP,
            "patch_level" to BindingState.REFUSED_PATCH,
            "a_reason_of_tomorrow" to BindingState.REFUSED_DEVICE,
        )
        for ((reason, state) in causes) {
            val b = binding(twoCertificates()).apply { afterSignIn() }
            val before = server.requestCount
            server.enqueue(nonceResponse())
            server.enqueue(refusal(""","attestation":{"reason":"$reason","permanent":true}"""))
            assertEquals(reason, BindingStep.GIVEN_UP, b.attempt())
            assertEquals("$reason, said once", state, b.refusals.first())
            now += TimeUnit.MINUTES.toMillis(11)
            assertEquals("$reason, not \"sign in again\" after the window", state, binding(twoCertificates()).state())
            assertEquals(BindingStep.GIVEN_UP, b.attempt())
            assertEquals("no further request", before + 2, server.requestCount)
        }
        binding(twoCertificates()).afterSignIn()
        assertEquals("the next sign-in tries again", BindingState.PENDING, binding(twoCertificates()).state())
    }

    @Test
    fun `a refusal for now goes on with a new key`() = runBlocking {
        val key = twoCertificates()
        val b = binding(key).apply { afterSignIn() }
        for (attestation in listOf(""","attestation":{"reason":"server_not_ready","permanent":false}""", "")) {
            server.enqueue(nonceResponse())
            server.enqueue(refusal(attestation))
            assertEquals(BindingStep.AGAIN, b.attempt())
            assertEquals(BindingState.PENDING, b.state())
        }
        assertEquals("each attempt with its own nonce", 2, key.created)
    }

    @Test
    fun `an older server that takes no key without attestation is not asked again`() = runBlocking {
        val b = binding(FakeKey(listOf(byteArrayOf(1)))).apply { afterSignIn() }
        server.enqueue(nonceResponse())
        server.enqueue(refusal(""))
        assertEquals(BindingStep.GIVEN_UP, b.attempt())
        assertEquals(BindingState.REFUSED_DEVICE, b.state())
    }

    @Test
    fun `a key refused for good at sign-in is not deposited again`() = runBlocking {
        val key = twoCertificates()
        val b = binding(key)
        b.signedInWith(bound = false, AttestationRefusal("foreign_app", permanent = true))
        b.afterSignIn()
        assertEquals(0, schedule.started)
        assertEquals(BindingState.REFUSED_APP, b.state())
        assertEquals(BindingState.REFUSED_APP, b.refusals.first())

        server.enqueue(nonceResponse())
        b.chainForSignIn()
        b.signedInWith(bound = false, AttestationRefusal("expired", permanent = false))
        server.enqueue(nonceResponse())
        b.chainForSignIn()
        assertEquals("the refused key is not offered again", 2, key.created)
        b.afterSignIn()
        assertEquals("only for now: deposited as before", 1, schedule.started)
        assertEquals(BindingState.PENDING, b.state())
    }

    @Test
    fun `a refusal keeps the key`() = runBlocking {
        val key = FakeKey(listOf(byteArrayOf(1), byteArrayOf(2)))
        val b = binding(key).apply { afterSignIn() }
        server.enqueue(nonceResponse())
        server.enqueue(TestApi.response("""{"success":false,"code":"device_key_deadline","error":"zu spät"}""", 403))
        b.attempt()
        assertEquals(0, key.discarded)
    }

    @Test
    fun `a failed first deposit binds later with the same key`() = runBlocking {
        val key = twoCertificates()
        binding(key).afterSignIn()
        server.enqueue(nonceResponse())
        server.enqueue(TestApi.response("""{"success":false,"error":"down"}""", 503))
        assertEquals(BindingStep.AGAIN, binding(key).attempt())
        assertEquals(BindingState.PENDING, binding(key).state())
        server.takeRequest()
        server.takeRequest()

        now += TimeUnit.SECONDS.toMillis(30)
        server.enqueue(ok())
        val afterRestart = binding(key)
        assertEquals(BindingStep.DONE, afterRestart.attempt())
        assertEquals("one key, created once", 1, key.created)
        val deposit = server.takeRequest()
        assertEquals("straight to the deposit, no new nonce", "/api/v2/device/key", deposit.path)
        assertEquals("Cgs=", JSONObject(deposit.body.readUtf8()).getJSONArray("chain").getString(0))
        assertEquals(BindingState.NONE, afterRestart.state())
    }

    @Test
    fun `after the window the state is failed`() = runBlocking {
        val key = twoCertificates()
        binding(key).afterSignIn()
        server.enqueue(nonceResponse())
        server.enqueue(TestApi.response("""{"success":false,"error":"down"}""", 503))
        binding(key).attempt()
        server.takeRequest()
        server.takeRequest()

        now += TimeUnit.MINUTES.toMillis(11)
        val later = binding(key)
        assertEquals(BindingState.FAILED, later.state())
        assertEquals(BindingStep.GIVEN_UP, later.attempt())
        assertEquals("no request after the window", null, server.takeRequest(200, TimeUnit.MILLISECONDS))
    }

    @Test
    fun `a deadline refusal ends the attempts`() = runBlocking {
        val b = binding(twoCertificates()).apply { afterSignIn() }
        server.enqueue(nonceResponse())
        server.enqueue(TestApi.response("""{"success":false,"code":"device_key_deadline","error":"zu spät"}""", 403))
        assertEquals(BindingStep.GIVEN_UP, b.attempt())
        assertEquals("shown at once, not only after ten minutes", BindingState.FAILED, b.state())
    }

    @Test
    fun `sign-out ends the binding`() = runBlocking {
        val key = twoCertificates()
        val b = binding(key).apply { afterSignIn() }
        b.forget()
        assertEquals(1, schedule.cancelled)
        assertEquals(1, key.discarded)
        assertEquals(BindingState.NONE, b.state())
        assertEquals("a leftover job binds nothing", BindingStep.DONE, b.attempt())
        assertEquals(0, server.requestCount)
    }

    @Test
    fun `a key bound at sign-in needs no deposit afterwards`() = runBlocking {
        val key = twoCertificates()
        val b = binding(key)
        server.enqueue(nonceResponse())
        assertEquals(listOf("Cgs=", Base64.getEncoder().encodeToString(byteArrayOf(12))), b.chainForSignIn())
        assertArrayEquals("the bind nonce's bytes are the challenge", nonce, key.challenge)
        assertEquals("/api/v2/auth/bind-nonce", server.takeRequest().path)
        b.signedInWith(bound = true)
        b.afterSignIn()
        assertEquals("nothing left to deposit", 0, schedule.started)
        assertEquals(BindingState.NONE, b.state())
    }

    @Test
    fun `a sign-in the server did not bind deposits as before`() = runBlocking {
        val key = twoCertificates()
        val b = binding(key)
        server.enqueue(nonceResponse())
        val first = b.chainForSignIn()
        assertEquals("the code step reuses the chain", first, b.chainForSignIn())
        assertEquals(1, key.created)
        assertEquals(1, server.requestCount)
        b.signedInWith(bound = false)
        b.afterSignIn()
        assertEquals(1, schedule.started)
        assertEquals(BindingState.PENDING, b.state())
    }

    @Test
    fun `without a bind nonce the sign-in goes out without a key`() = runBlocking {
        val key = twoCertificates()
        server.enqueue(TestApi.response("""{"success":false,"error":"not found"}""", 404))
        assertEquals(null, binding(key).chainForSignIn())
        assertEquals("an older server: no key made", 0, key.created)
    }

    @Test
    fun `a key that cannot sign is never bound`() = runBlocking {
        val key = FakeKey(listOf(byteArrayOf(1), byteArrayOf(2)), signs = false)
        server.enqueue(nonceResponse())
        assertEquals("the sign-in goes out without a key", null, binding(key).chainForSignIn())
        assertEquals("the broken key is gone", 1, key.discarded)

        val b = binding(key).apply { afterSignIn() }
        server.enqueue(nonceResponse())
        assertEquals(BindingStep.GIVEN_UP, b.attempt())
        assertEquals("a new sign-in would end the same way", BindingState.REFUSED_DEVICE, b.state())
        server.takeRequest()
        server.takeRequest()
        assertEquals("no deposit either", null, server.takeRequest(200, TimeUnit.MILLISECONDS))
        assertEquals(2, key.discarded)
    }
}
