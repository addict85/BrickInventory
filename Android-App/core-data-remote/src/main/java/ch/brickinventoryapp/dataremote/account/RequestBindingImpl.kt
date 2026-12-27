package ch.brickinventoryapp.dataremote.account

import ch.brickinventoryapp.contract.AttestationRefusal
import ch.brickinventoryapp.contract.DeviceKeyRequest
import ch.brickinventoryapp.contract.KeyDeposit
import ch.brickinventoryapp.dataapi.session.BindingState
import ch.brickinventoryapp.dataapi.session.RequestBinding
import ch.brickinventoryapp.dataremote.api.DeviceApi
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.resources.log.AppLog
import ch.brickinventoryapp.security.RequestKeyStore
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import okhttp3.ResponseBody
import java.util.Base64
import javax.inject.Inject
import javax.inject.Singleton

/** What one attempt left behind; the worker maps it onto WorkManager's results. */
internal enum class BindingStep { DONE, AGAIN, GIVEN_UP }

/** Starts and stops the attempts; WorkManager on the device, so they outlive the process. */
internal interface BindingSchedule {
    fun start()
    fun cancel()
}

/** The request key for the sign-in request itself; NONE sends none (tests, clients without a device key). */
public interface SignInBinding {
    public suspend fun chainForSignIn(): List<String>?
    public fun signedInWith(bound: Boolean, refusal: AttestationRefusal? = null)

    public companion object {
        public val NONE: SignInBinding = object : SignInBinding {
            override suspend fun chainForSignIn(): List<String>? = null
            override fun signedInWith(bound: Boolean, refusal: AttestationRefusal?) = Unit
        }
    }
}

/** Ends the binding at sign-out: no attempt may bind the next account's access to this account's key. */
public fun interface BindingReset {
    public fun forget()
}

/**
 * Nonce, a new attested key, deposit — repeated until the server's window closes. A failure keeps the key and its
 * chain: the server ignores proofs of an access without a key, while a key replaced after a lost answer would leave
 * the bound access unsigned. Redepositing the same chain is safe, the server answers it as already bound.
 * A device without attestation sends its key's own certificate: whether that is enough is the operator's choice.
 */
@Singleton
internal class RequestBindingImpl @Inject constructor(
    private val api: DeviceApi,
    private val key: RequestKeyStore,
    private val journal: BindingJournal,
    private val schedule: BindingSchedule,
    private val json: Json,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
) : RequestBinding, BindingReset, SignInBinding {

    /** Set when the sign-in request itself carried the key and the server bound it: nothing left to deposit. */
    @Volatile private var boundAtSignIn = false

    /** The chain made for the last sign-in attempt; a second attempt (code, passkey) within the window reuses it. */
    @Volatile private var signInChain: Pair<Long, List<String>>? = null

    /** What the server refused for good at the sign-in itself; a deposit would get the same answer. */
    @Volatile private var refusedAtSignIn: BindingState? = null

    private val refused = Channel<BindingState>(Channel.CONFLATED)
    override val refusals: Flow<BindingState> = refused.receiveAsFlow()

    override fun afterSignIn() {
        if (boundAtSignIn) {
            boundAtSignIn = false
            journal.clear()
            return
        }
        journal.begin()
        val cause = refusedAtSignIn.also { refusedAtSignIn = null }
        if (cause != null) refuse(cause) else schedule.start()
    }

    /**
     * A fresh key whose attestation carries the server's bind nonce, for the sign-in request itself (server: same
     * request, no window for a copied token). Null when the server has no nonce (an older version) or no key could
     * be made: the sign-in then goes out without, and [afterSignIn] deposits as before.
     */
    override suspend fun chainForSignIn(): List<String>? {
        val nowMillis = journal.nowMillis()
        signInChain?.let { (at, chain) -> if (nowMillis - at < REUSE_MILLIS) return chain }
        val nonce = (safeCall { api.bindNonce() } as? Outcome.Success)?.data?.nonce ?: return null
        val challenge = catchUnlessCancelled { Base64.getUrlDecoder().decode(nonce) }.getOrNull() ?: return null
        val chain = withContext(io) { usableChain(challenge) }
        if (chain.isNullOrEmpty()) return null
        return chain.map { Base64.getEncoder().encodeToString(it) }.also { signInChain = nowMillis to it }
    }

    /** What the server answered to the key sent along; only a token that is bound skips the deposit. */
    override fun signedInWith(bound: Boolean, refusal: AttestationRefusal?) {
        boundAtSignIn = bound
        refusedAtSignIn = refusal?.forGood()
        // A refused key is not offered again: the next attempt needs a new one with a new nonce.
        if (bound || refusal != null) signInChain = null
    }

    override fun state(): BindingState = journal.state()

    override fun forget() {
        boundAtSignIn = false
        refusedAtSignIn = null
        signInChain = null
        schedule.cancel()
        journal.clear()
        key.discard()
    }

    suspend fun attempt(): BindingStep {
        when (withContext(io) { journal.state() }) {
            BindingState.NONE -> return BindingStep.DONE
            BindingState.FAILED, BindingState.REFUSED_DEVICE, BindingState.REFUSED_APP, BindingState.REFUSED_PATCH ->
                return BindingStep.GIVEN_UP
            BindingState.PENDING -> Unit
        }
        val chain = withContext(io) { journal.chain() } ?: when (val fresh = freshChain()) {
            null -> return BindingStep.AGAIN
            else -> fresh.ifEmpty { return giveUpFor(BindingState.REFUSED_DEVICE) }
        }
        withContext(io) { journal.keepChain(chain) }
        val request = DeviceKeyRequest(chain = chain.map { Base64.getEncoder().encodeToString(it) }, purpose = PURPOSE)
        var refusal: AttestationRefusal? = null
        val r = safeCall { api.depositChain(request).also { refusal = refusalIn(it.errorBody()) } }
        // An older server names no cause; it takes no key without attestation, so trying on would only end in "sign in again".
        val cause = refusal?.forGood() ?: BindingState.REFUSED_DEVICE.takeIf { refusal == null && chain.size < 2 }
        return withContext(io) {
            when (r) {
                is Outcome.Success -> BindingStep.DONE.also { journal.clear() }
                is Outcome.Failure if r.code in FINAL_CODES -> BindingStep.GIVEN_UP.also { journal.giveUp() }
                is Outcome.Failure if r.code == ErrorCode.DEVICE_KEY_ATTESTATION && cause != null -> giveUpFor(cause)
                // Mostly a nonce that expired or was taken: the next attempt starts with a new one.
                is Outcome.Failure if r.code == ErrorCode.DEVICE_KEY_ATTESTATION ->
                    BindingStep.AGAIN.also { journal.dropChain() }
                is Outcome.Failure -> BindingStep.AGAIN
            }
        }
    }

    /** null: try again later; empty: no key of this device signs, no attempt will ever bind it. */
    private suspend fun freshChain(): List<ByteArray>? {
        val nonce = (safeCall { api.keyNonce() } as? Outcome.Success)?.data?.nonce ?: return null
        val challenge = catchUnlessCancelled { Base64.getUrlDecoder().decode(nonce) }.getOrNull() ?: return null
        return withContext(io) { usableChain(challenge) }
    }

    /**
     * A new key only if it can also sign: a bound key that fails on the first request would end every session
     * right after sign-in. A key that cannot sign is discarded, so the access stays unbound.
     */
    private fun usableChain(challenge: ByteArray): List<ByteArray>? {
        val chain = catchUnlessCancelled { key.createWithAttestation(challenge) }.getOrNull() ?: return null
        val signs = catchUnlessCancelled { key.sign(PROBE) != null }.getOrDefault(false)
        if (signs) return chain
        AppLog.warning("Binding", "The new request key does not sign; the access stays unbound")
        catchUnlessCancelled { key.discard() }
        return emptyList()
    }

    private suspend fun giveUpFor(cause: BindingState): BindingStep {
        withContext(io) { refuse(cause) }
        return BindingStep.GIVEN_UP
    }

    private fun refuse(cause: BindingState) {
        AppLog.warning("Binding", "The server does not bind this device ($cause); the access stays unbound")
        journal.refuse(cause)
        refused.trySend(cause)
    }

    /** Read from a copy: safeCall reads the sentence and the code from the same body. */
    private fun refusalIn(body: ResponseBody?): AttestationRefusal? = body?.let {
        catchUnlessCancelled { json.decodeFromString<KeyDeposit>(it.source().peek().readUtf8()).attestation }.getOrNull()
    }

    /** What to tell the person; null while a new attempt can still succeed. */
    private fun AttestationRefusal.forGood(): BindingState? = when {
        !permanent -> null
        reason == "foreign_app" -> BindingState.REFUSED_APP
        reason == "patch_level" -> BindingState.REFUSED_PATCH
        else -> BindingState.REFUSED_DEVICE
    }

    private companion object {
        const val PURPOSE = "request"
        val PROBE = "BrickInventory-Probe".toByteArray()

        /** Below the server's ten minutes for a bind nonce, with room for a slow second factor. */
        const val REUSE_MILLIS = 5 * 60 * 1000L
        val FINAL_CODES = setOf(ErrorCode.DEVICE_KEY_DEADLINE, ErrorCode.DEVICE_KEY_EXISTS)
    }
}
