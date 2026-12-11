package ch.brickinventoryapp.auth

import ch.brickinventoryapp.model.step.KeyNonce
import ch.brickinventoryapp.model.step.StepBinding
import ch.brickinventoryapp.model.step.StepResponse
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.Base64

/** The Keystore part of the binding; Robolectric can't do attestation, tests inject it. */
public interface AttestableKey {
    /** A new key with [challenge] as the attestation challenge; its chain as DER, leaf first. */
    public fun createWithAttestation(challenge: ByteArray): List<ByteArray>
}

/**
 * After signing in: fetch a nonce, generate the key with it, and deposit the chain.
 * The nonce makes the chain one-time-use; without it, another device's chain
 * could be resubmitted.
 */
public class KeyBinding(
    private val binding: StepBinding,
    private val key: AttestableKey,
    private val keystore: CoroutineDispatcher = Dispatchers.Default,
) {
    public sealed interface Verdict {
        public data object Bound : Verdict

        /** The device cannot generate a key with attestation. */
        public data object WithoutAttestation : Verdict
        public data class Rejected(val message: String?) : Verdict
    }

    public suspend fun bind(): Verdict {
        val nonce = when (val n = binding.keyNonce()) {
            is KeyNonce.Nonce -> n.value
            is KeyNonce.Rejected -> return Verdict.Rejected(n.message)
        }
        val challenge = catchUnlessCancelled { Base64.getUrlDecoder().decode(nonce) }.getOrNull()
            ?: return Verdict.Rejected(null)
        val chain = withContext(keystore) { catchUnlessCancelled { key.createWithAttestation(challenge) }.getOrNull() }
        // Without attestation, the Keystore only supplies the key's self-signed certificate.
        if (chain == null || chain.size < 2) return Verdict.WithoutAttestation
        return when (val r = binding.depositChain(chain)) {
            StepResponse.Free -> Verdict.Bound
            is StepResponse.Rejected -> Verdict.Rejected(r.message)
            is StepResponse.Challenge, StepResponse.NotBound, is StepResponse.NoKey -> Verdict.Rejected(null)
        }
    }
}
