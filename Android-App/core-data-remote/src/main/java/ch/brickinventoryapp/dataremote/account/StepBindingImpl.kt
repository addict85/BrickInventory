package ch.brickinventoryapp.dataremote.account

import ch.brickinventoryapp.contract.DeviceKeyRequest
import ch.brickinventoryapp.contract.StepApprovalRequest
import ch.brickinventoryapp.contract.StepChallengeRequest
import ch.brickinventoryapp.dataremote.api.DeviceApi
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.step.KeyNonce
import ch.brickinventoryapp.model.step.StepAction
import ch.brickinventoryapp.model.step.StepBinding
import ch.brickinventoryapp.model.step.StepResponse
import kotlinx.coroutines.delay
import retrofit2.Response
import java.util.Base64
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The step guard at the server. Every refusal, even 404 or no network, stops the step: a fallback would be a path a
 * third party only needs to trigger. Only `device_key_missing` has its own answer ([StepResponse.NoKey]).
 */
@Singleton
internal class StepBindingImpl @Inject constructor(
    private val api: DeviceApi,
) : StepBinding {

    override suspend fun challenge(action: StepAction): StepResponse {
        val identifier = action.identifier ?: return StepResponse.NotBound
        return when (val r = again { api.stepChallenge(StepChallengeRequest(identifier)) }) {
            is Outcome.Success -> StepResponse.Challenge(r.data.challenge, r.data.message)
            // By its code, not its sentence: StepFlow decides per action whether the lock alone is enough.
            is Outcome.Failure.Server if r.code == ErrorCode.DEVICE_KEY_MISSING ->
                StepResponse.NoKey(r.message.ifBlank { null })
            is Outcome.Failure -> StepResponse.Rejected(r.message.ifBlank { null })
        }
    }

    override suspend fun release(challenge: String, signature: ByteArray): StepResponse {
        val request = StepApprovalRequest(challenge, Base64.getEncoder().encodeToString(signature))
        var repeated = false
        val r = again({ repeated = true }) { api.stepRelease(request) }
        return when {
            r is Outcome.Success -> StepResponse.Free
            // The first attempt may have arrived and used the challenge up: that says nothing about the signature.
            repeated && r.code() == ErrorCode.STEP_SIGNATURE_INVALID -> StepResponse.Rejected(null)
            else -> StepResponse.Rejected((r as? Outcome.Failure)?.message?.ifBlank { null })
        }
    }

    /**
     * A second attempt after a broken connection or a Keystore that was busy with the prompt just now: the person has
     * already confirmed, and one lost request would ask for the fingerprint again. Not after a timeout, which has
     * waited long enough, and never after an answer.
     */
    private suspend fun <T> again(onRepeat: () -> Unit = {}, call: suspend () -> Response<T>): Outcome<T> {
        val first = safeCall(call)
        if (first !is Outcome.Failure.Network) return first
        onRepeat()
        delay(REPEAT_AFTER_MS)
        return safeCall(call)
    }

    private fun Outcome<*>.code(): ErrorCode? = (this as? Outcome.Failure)?.code

    override suspend fun keyNonce(): KeyNonce = when (val r = safeCall { api.keyNonce() }) {
        is Outcome.Success -> KeyNonce.Nonce(r.data.nonce)
        is Outcome.Failure -> KeyNonce.Rejected(bindingMessage(r))
    }

    /** The server's sentence only on its refusal: a network error after the sign-in is not worth a message. */
    override suspend fun depositChain(chain: List<ByteArray>): StepResponse {
        val request = DeviceKeyRequest(chain = chain.map { Base64.getEncoder().encodeToString(it) })
        return when (val r = safeCall { api.depositChain(request) }) {
            is Outcome.Success -> StepResponse.Free
            is Outcome.Failure -> StepResponse.Rejected(if (r is Outcome.Failure.Server) bindingMessage(r) else null)
        }
    }

    /**
     * Too late or already bound: the access simply stays without a new key. Its "sign in again"
     * asks for nothing the person needs — voucher steps work without a key, and the other
     * steps say so themselves (device_key_missing) when they are tried.
     */
    private fun bindingMessage(r: Outcome.Failure): String? =
        if (r.code in QUIET_BINDING_CODES) null else r.message.ifBlank { null }

    private companion object {
        const val REPEAT_AFTER_MS = 300L
        val QUIET_BINDING_CODES = setOf(ErrorCode.DEVICE_KEY_DEADLINE, ErrorCode.DEVICE_KEY_EXISTS)
    }
}
