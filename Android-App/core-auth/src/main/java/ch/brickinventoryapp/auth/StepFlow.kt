package ch.brickinventoryapp.auth

import ch.brickinventoryapp.model.step.StepAction
import ch.brickinventoryapp.model.step.StepBinding
import ch.brickinventoryapp.model.step.StepResponse
import java.security.Signature

/**
 * A confirmation from the challenge to the release on the server, without Android: first the server asks,
 * then the screen lock ([unlock] supplies the signature released by the Keystore), and finally the server
 * checks the signature. It only proceeds if both sides agreed.
 */
public class StepFlow(private val binding: StepBinding, private val approval: StepApproval) {

    public sealed interface Verdict {
        public data object Next : Verdict

        /** The lock was cancelled or didn't produce a valid signature. */
        public data object Cancelled : Verdict
        public data class Rejected(val message: String?) : Verdict

        /** No device key in the Keystore, and the step needs one. */
        public data object NoKey : Verdict
    }

    public suspend fun confirm(action: StepAction, unlock: suspend () -> Signature?): Verdict {
        val c = binding.challenge(action)
        val message = when (c) {
            is StepResponse.Challenge -> c.message.toByteArray(Charsets.UTF_8)
            is StepResponse.Rejected -> return Verdict.Rejected(c.message)
            StepResponse.Free -> return Verdict.Rejected(null)
            // Without a binding on the server, the check stays on the device: a fresh nonce.
            StepResponse.NotBound -> approval.nonce()
            // The server opens such a step without a key anyway; everything else stays closed.
            is StepResponse.NoKey -> if (action.lockWithoutKey) approval.nonce() else return Verdict.Rejected(c.message)
        }
        val signature = approval.signature(unlock(), message) ?: return Verdict.Cancelled
        if (c !is StepResponse.Challenge) return Verdict.Next
        return when (val f = binding.release(c.challenge, signature)) {
            StepResponse.Free -> Verdict.Next
            is StepResponse.Rejected -> Verdict.Rejected(f.message)
            is StepResponse.Challenge, StepResponse.NotBound, is StepResponse.NoKey -> Verdict.Rejected(null)
        }
    }

    /**
     * Without a key in the Keystore only a step the server opens without one ([StepAction.lockWithoutKey])
     * goes on, after the plain screen lock ([unlock]: confirmed or not); the server is not asked.
     */
    public suspend fun confirmWithoutKey(action: StepAction, unlock: suspend () -> Boolean): Verdict = when {
        !action.lockWithoutKey -> Verdict.NoKey
        unlock() -> Verdict.Next
        else -> Verdict.Cancelled
    }
}
