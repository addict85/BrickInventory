package ch.brickinventoryapp.dataremote.account

import ch.brickinventoryapp.contract.DeviceKeyRequest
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
import kotlinx.coroutines.withContext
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
    public fun signedInWith(bound: Boolean)

    public companion object {
        public val NONE: SignInBinding = object : SignInBinding {
            override suspend fun chainForSignIn(): List<String>? = null
            override fun signedInWith(bound: Boolean) = Unit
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
 */
@Singleton
internal class RequestBindingImpl @Inject constructor(
    private val api: DeviceApi,
    private val key: RequestKeyStore,
    private val journal: BindingJournal,
    private val schedule: BindingSchedule,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
) : RequestBinding, BindingReset, SignInBinding {

    /** Set when the sign-in request itself carried the key and the server bound it: nothing left to deposit. */
    @Volatile private var boundAtSignIn = false

    /** The chain made for the last sign-in attempt; a second attempt (code, passkey) within the window reuses it. */
    @Volatile private var signInChain: Pair<Long, List<String>>? = null

    override fun afterSignIn() {
        if (boundAtSignIn) {
            boundAtSignIn = false
            journal.clear()
            return
        }
        journal.begin()
        schedule.start()
    }

    /**
     * A fresh key whose attestation carries the server's bind nonce, for the sign-in request itself (server: same
     * request, no window for a copied token). Null when the server has no nonce (an older version) or the device
     * cannot attest: the sign-in then goes out without, and [afterSignIn] deposits as before.
     */
    override suspend fun chainForSignIn(): List<String>? {
        val nowMillis = journal.nowMillis()
        signInChain?.let { (at, chain) -> if (nowMillis - at < REUSE_MILLIS) return chain }
        val nonce = (safeCall { api.bindNonce() } as? Outcome.Success)?.data?.nonce ?: return null
        val challenge = catchUnlessCancelled { Base64.getUrlDecoder().decode(nonce) }.getOrNull() ?: return null
        val chain = withContext(io) { usableChain(challenge) }
        if (chain == null || chain.size < 2) return null
        return chain.map { Base64.getEncoder().encodeToString(it) }.also { signInChain = nowMillis to it }
    }

    /** What the server answered to the key sent along; only a token that is bound skips the deposit. */
    override fun signedInWith(bound: Boolean) {
        boundAtSignIn = bound
        if (bound) signInChain = null
    }

    override fun state(): BindingState = journal.state()

    override fun forget() {
        boundAtSignIn = false
        signInChain = null
        schedule.cancel()
        journal.clear()
        key.discard()
    }

    suspend fun attempt(): BindingStep {
        when (withContext(io) { journal.state() }) {
            BindingState.NONE -> return BindingStep.DONE
            BindingState.FAILED -> return BindingStep.GIVEN_UP
            BindingState.PENDING -> Unit
        }
        val chain = withContext(io) { journal.chain() } ?: when (val fresh = freshChain()) {
            null -> return BindingStep.AGAIN
            else -> fresh.ifEmpty { return unsupported() }
        }
        withContext(io) { journal.keepChain(chain) }
        val request = DeviceKeyRequest(chain = chain.map { Base64.getEncoder().encodeToString(it) }, purpose = PURPOSE)
        val r = safeCall { api.depositChain(request) }
        return withContext(io) {
            when (r) {
                is Outcome.Success -> BindingStep.DONE.also { journal.clear() }
                is Outcome.Failure if r.code in FINAL_CODES -> BindingStep.GIVEN_UP.also { journal.giveUp() }
                // Mostly a nonce that expired or was taken: the next attempt starts with a new one.
                is Outcome.Failure if r.code == ErrorCode.DEVICE_KEY_ATTESTATION ->
                    BindingStep.AGAIN.also { journal.dropChain() }
                is Outcome.Failure -> BindingStep.AGAIN
            }
        }
    }

    /** null: try again later; empty: this device cannot attest, no attempt will ever bind it. */
    private suspend fun freshChain(): List<ByteArray>? {
        val nonce = (safeCall { api.keyNonce() } as? Outcome.Success)?.data?.nonce ?: return null
        val challenge = catchUnlessCancelled { Base64.getUrlDecoder().decode(nonce) }.getOrNull() ?: return null
        val chain = withContext(io) { usableChain(challenge) }
        // Without attestation the keystore only gives the key's own certificate, which the server refuses.
        return if (chain == null || chain.size < 2) emptyList() else chain
    }

    /**
     * A new key only if it can also sign: a bound key that fails on the first request would end every session
     * right after sign-in. A key that cannot sign is discarded, so the access stays unbound as on a device
     * without attestation.
     */
    private fun usableChain(challenge: ByteArray): List<ByteArray>? {
        val chain = catchUnlessCancelled { key.createWithAttestation(challenge) }.getOrNull() ?: return null
        val signs = catchUnlessCancelled { key.sign(PROBE) != null }.getOrDefault(false)
        if (signs) return chain
        AppLog.warning("Binding", "The new request key does not sign; the access stays unbound")
        catchUnlessCancelled { key.discard() }
        return emptyList()
    }

    private suspend fun unsupported(): BindingStep {
        AppLog.warning("Binding", "No key attestation on this device; the access stays unbound")
        withContext(io) { journal.clear() }
        return BindingStep.DONE
    }

    private companion object {
        const val PURPOSE = "request"
        val PROBE = "BrickInventory-Probe".toByteArray()

        /** Below the server's ten minutes for a bind nonce, with room for a slow second factor. */
        const val REUSE_MILLIS = 5 * 60 * 1000L
        val FINAL_CODES = setOf(ErrorCode.DEVICE_KEY_DEADLINE, ErrorCode.DEVICE_KEY_EXISTS)
    }
}
