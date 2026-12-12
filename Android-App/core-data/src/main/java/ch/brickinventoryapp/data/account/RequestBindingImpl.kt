package ch.brickinventoryapp.data.account

import ch.brickinventoryapp.contract.DeviceKeyRequest
import ch.brickinventoryapp.data.api.DeviceApi
import ch.brickinventoryapp.data.repository.safeCall
import ch.brickinventoryapp.dataapi.session.BindingState
import ch.brickinventoryapp.dataapi.session.RequestBinding
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.network.util.AppLog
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

/** Ends the binding at sign-out: no attempt may bind the next account's access to this account's key. */
internal fun interface BindingReset {
    fun forget()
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
) : RequestBinding, BindingReset {

    override fun afterSignIn() {
        journal.begin()
        schedule.start()
    }

    override fun state(): BindingState = journal.state()

    override fun forget() {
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
        val chain = withContext(io) { catchUnlessCancelled { key.createWithAttestation(challenge) }.getOrNull() }
        // Without attestation the keystore only gives the key's own certificate, which the server refuses.
        return if (chain == null || chain.size < 2) emptyList() else chain
    }

    private suspend fun unsupported(): BindingStep {
        AppLog.warning("Binding", "No key attestation on this device; the access stays unbound")
        withContext(io) { journal.clear() }
        return BindingStep.DONE
    }

    private companion object {
        const val PURPOSE = "request"
        val FINAL_CODES = setOf(ErrorCode.DEVICE_KEY_DEADLINE, ErrorCode.DEVICE_KEY_EXISTS)
    }
}
