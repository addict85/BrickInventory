package ch.brickinventoryapp.auth

import ch.brickinventoryapp.model.step.KeyNonce
import ch.brickinventoryapp.model.step.StepAction
import ch.brickinventoryapp.model.step.StepBinding
import ch.brickinventoryapp.model.step.StepResponse
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.security.KeyPairGenerator
import java.security.PublicKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64

/**
 * The step guard's paths without a device: screen lock, Keystore key and clock are fakes, the server checks
 * the signature like `src/devices/deviceChallenge.ts`.
 *
 * Counter-checks (each made by hand, the named test turned red):
 *   confirm() without `deadline.applies()` → "a confirmation holds until the deadline" (second prompt counted)
 *   `deadline.confirmed()` also on Rejected → "a refusal by the server confirms nothing"
 *   no lock: `next()` instead of `withoutLock.question` → "without a screen lock it asks before going on"
 *   no key: `flow.confirm` with a dummy signature instead of confirmWithoutKey → "without a key only a step the server
 *   opens without one goes on" (ADMIN went on)
 *   bindToServer() without the `lock.secure()` check → "binding needs a screen lock" (chain deposited)
 *   bindToServer() ignoring WithoutAttestation / Rejected → "a failed binding is reported" (counter 0, refusals empty)
 *   forTarget() passing StepAction.LOCAL → "a guard for one target confirms that action" (second prompt)
 *   StepGuard's default confirm(reason, action, next) not forwarding to confirm(reason, next) → same test, "a plain guard
 *   ignores the action"
 *   WithoutLock.cancel() leaving the question → "a declined follow-up question runs nothing" (still waiting)
 */
class StepGuardTest {

    private val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()

    private inner class SoftwareKey(var present: Boolean = true) : StepKey {
        var attested = 0

        /** Without attestation the Keystore hands out the key's self-signed certificate alone. */
        var withAttestation = true

        override fun signature(): Signature {
            check(present) { "no key" }
            return Signature.getInstance(StepApproval.SIGNATURE_SCHEME).apply { initSign(pair.private) }
        }
        override fun public(): PublicKey = pair.public
        override fun createWithAttestation(challenge: ByteArray): List<ByteArray> {
            attested++
            return if (withAttestation) listOf(byteArrayOf(1), byteArrayOf(2)) else listOf(byteArrayOf(1))
        }
    }

    private class Lock(var secure: Boolean = true, var release: Boolean = true) : ScreenLock {
        var prompts = 0
        override fun secure() = secure
        override suspend fun unlock(reason: String, signature: Signature): Signature? = signature.takeIf {
            prompts++
            release
        }
        override suspend fun unlockWithoutKey(reason: String): Boolean {
            prompts++
            return release
        }
    }

    private inner class Server(var answer: StepResponse? = null, val chainAnswer: StepResponse = StepResponse.Free) : StepBinding {
        var deposited = 0
        private var asked = ""
        override suspend fun challenge(action: StepAction): StepResponse =
            answer ?: StepResponse.Challenge("c-1", "release ${action.identifier}").also { asked = it.message }
        override suspend fun release(challenge: String, signature: ByteArray): StepResponse {
            val ok = Signature.getInstance(StepApproval.SIGNATURE_SCHEME).run {
                initVerify(pair.public)
                update(asked.toByteArray(Charsets.UTF_8))
                verify(signature)
            }
            return if (ok) StepResponse.Free else StepResponse.Rejected("falsch")
        }
        override suspend fun keyNonce(): KeyNonce = KeyNonce.Nonce(Base64.getUrlEncoder().encodeToString(byteArrayOf(9, 9)))
        override suspend fun depositChain(chain: List<ByteArray>): StepResponse {
            deposited++
            return chainAnswer
        }
    }

    private var now = 1_000L
    private val noKeys = mutableListOf<Unit>()
    private val refusals = mutableListOf<String?>()
    private var withoutAttestation = 0

    private fun guard(lock: ScreenLock, key: StepKey = SoftwareKey(), server: StepBinding = Server()) = DevicesStepProtection(
        lock,
        key,
        CoroutineScope(Dispatchers.Unconfined),
        Dispatchers.Unconfined,
        { now },
        server,
        noKey = { noKeys += Unit },
        declined = { refusals += it },
        withoutAttestation = { withoutAttestation++ },
    )

    @Test
    fun `a confirmation holds until the deadline`() {
        val lock = Lock()
        val guard = guard(lock)
        var done = 0
        guard.confirm("Verwaltung", StepAction.ADMIN) { done++ }
        now += ConfirmationDeadline.DURATION_MS - 1
        guard.confirm("Verwaltung", StepAction.ADMIN) { done++ }
        assertEquals("both steps ran", 2, done)
        assertEquals("only the first asked", 1, lock.prompts)
        now += 1
        guard.confirm("Verwaltung", StepAction.ADMIN) { done++ }
        assertEquals("past the deadline it asks again", 2, lock.prompts)
        guard.forgetNow()
        guard.confirm("Verwaltung", StepAction.ADMIN) { done++ }
        assertEquals("leaving the app forgets the confirmation", 3, lock.prompts)
    }

    @Test
    fun `a refusal by the server confirms nothing`() {
        val lock = Lock()
        val guard = guard(lock, server = Server(StepResponse.Rejected("Bitte neu anmelden")))
        var done = 0
        guard.confirm("Verwaltung", StepAction.ADMIN) { done++ }
        guard.confirm("Verwaltung", StepAction.ADMIN) { done++ }
        assertEquals(0, done)
        assertEquals(listOf<String?>("Bitte neu anmelden", "Bitte neu anmelden"), refusals)
        assertEquals("the server refused before the prompt", 0, lock.prompts)
    }

    @Test
    fun `a cancelled prompt neither goes on nor complains`() {
        val guard = guard(Lock(release = false))
        var done = 0
        guard.confirm("Verwaltung", StepAction.ADMIN) { done++ }
        assertEquals(0, done)
        assertEquals(emptyList<String?>(), refusals)
        assertEquals(0, noKeys.size)
    }

    @Test
    fun `without a screen lock it asks before going on`() {
        val lock = Lock(secure = false)
        val guard = guard(lock)
        var done = 0
        guard.confirm("Gutschein-PIN") { done++ }
        assertEquals("nothing ran silently", 0, done)
        assertEquals("Gutschein-PIN", guard.withoutLock.waiting.value?.reason)
        guard.withoutLock.proceed()
        assertEquals(1, done)
        guard.confirm("Gutschein-PIN") { done++ }
        assertEquals("the yes counts until the deadline", 2, done)
        assertEquals("no prompt without a lock", 0, lock.prompts)
    }

    @Test
    fun `without a key only a step the server opens without one goes on`() {
        val lock = Lock()
        val guard = guard(lock, key = SoftwareKey(present = false))
        var done = 0
        guard.confirm("Verwaltung", StepAction.ADMIN) { done++ }
        assertEquals("admin needs a key", 0, done)
        assertEquals(1, noKeys.size)
        assertEquals("no prompt for a step that cannot pass", 0, lock.prompts)
        guard.confirm("Gutschein-PIN", StepAction.VOUCHER) { done++ }
        assertEquals("the voucher opens after the plain screen lock", 1, done)
        assertEquals(1, lock.prompts)
    }

    @Test
    fun `binding needs a screen lock`() {
        val server = Server()
        val key = SoftwareKey()
        guard(Lock(secure = false), key, server).bindToServer()
        assertEquals(0, key.attested)
        assertEquals(0, server.deposited)
        guard(Lock(), key, server).bindToServer()
        assertEquals(1, key.attested)
        assertEquals(1, server.deposited)
    }

    @Test
    fun `the deadline is per action`() {
        val lock = Lock()
        val guard = guard(lock)
        guard.confirm("Verwaltung", StepAction.ADMIN) {}
        guard.confirm("Zweiter Faktor", StepAction.SECOND_FACTOR) {}
        assertEquals("a release on the server applies to one action only", 2, lock.prompts)
        assertNull(guard.withoutLock.waiting.value)
    }

    @Test
    fun `a failed binding is reported`() {
        val key = SoftwareKey().apply { withAttestation = false }
        val server = Server()
        guard(Lock(), key, server).bindToServer()
        assertEquals("no attestation on this device", 1, withoutAttestation)
        assertEquals("a bare certificate is not deposited", 0, server.deposited)
        guard(Lock(), SoftwareKey(), Server(chainAnswer = StepResponse.Rejected("Kette ungültig"))).bindToServer()
        assertEquals(listOf<String?>("Kette ungültig"), refusals)
        assertEquals(1, withoutAttestation)
    }

    @Test
    fun `a guard for one target confirms that action`() {
        val lock = Lock()
        val guard = guard(lock)
        var done = 0
        guard.forTarget(StepAction.ADMIN).confirm("Verwaltung") { done++ }
        guard.confirm("Verwaltung", StepAction.ADMIN) { done++ }
        assertEquals(2, done)
        assertEquals("the second call found the release for ADMIN", 1, lock.prompts)
        guard.confirm("Verwaltung") { done++ }
        assertEquals("a step without target is another action", 2, lock.prompts)

        val reasons = mutableListOf<String>()
        StepGuard { reason, next ->
            reasons += reason
            next()
        }.forTarget(StepAction.ADMIN).confirm("Codes") { done++ }
        assertEquals("a plain guard ignores the action", listOf("Codes"), reasons)
        assertEquals(4, done)
    }

    @Test
    fun `a declined follow-up question runs nothing`() {
        val guard = guard(Lock(secure = false))
        var done = 0
        guard.confirm("Gutschein-PIN") { done++ }
        guard.withoutLock.cancel()
        assertNull(guard.withoutLock.waiting.value)
        guard.withoutLock.proceed()
        assertEquals(0, done)
    }
}
