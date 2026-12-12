package ch.brickinventoryapp.model.step

/**
 * [identifier] is the server's action; without it the check stays on the device (before sign-in).
 * [lockWithoutKey]: the server lets an access without device key through to the step, which then asks for a
 * step-up proof (src/account/http/revealRelease.ts); the app asks for the screen lock first.
 */
public enum class StepAction(public val identifier: String?, public val lockWithoutKey: Boolean = false) {
    VOUCHER("voucher", lockWithoutKey = true),
    ADMIN("admin"),
    SECOND_FACTOR("second_factor"),
    LOCAL(null),
}

/** What the server says about a step; [Rejected.message] null means: no response. */
public sealed interface StepResponse {
    public data class Challenge(val challenge: String, val message: String) : StepResponse
    public data object Free : StepResponse

    /** A step without action at the server ([StepAction.LOCAL]): the check stays on the device. */
    public data object NotBound : StepResponse

    /** The server has no device key for this access (`device_key_missing`); [message] as with [Rejected]. */
    public data class NoKey(val message: String?) : StepResponse
    public data class Rejected(val message: String?) : StepResponse
}

/** The nonce the keystore key carries as attestation challenge ([Nonce.value]: Base64url). */
public sealed interface KeyNonce {
    public data class Nonce(val value: String) : KeyNonce
    public data class Rejected(val message: String?) : KeyNonce
}

/** The path to the server; core-data implements it, core-ui asks it before every step. */
public interface StepBinding {
    /** [StepResponse.Challenge], [StepResponse.NotBound], [StepResponse.NoKey] or [StepResponse.Rejected]. */
    public suspend fun challenge(action: StepAction): StepResponse

    /** [StepResponse.Free] or [StepResponse.Rejected]. */
    public suspend fun release(challenge: String, signature: ByteArray): StepResponse

    /**
     * Only right after sign-in. There is no path without nonce: the server accepts
     * no bare key, a fallback to it could only be forced.
     */
    public suspend fun keyNonce(): KeyNonce = KeyNonce.Rejected(null)

    /** The attestation chain (DER per certificate, leaf first): [StepResponse.Free] or [StepResponse.Rejected]. */
    public suspend fun depositChain(chain: List<ByteArray>): StepResponse = StepResponse.Rejected(null)

    public companion object {
        /** Without server, for tests and activities without account. */
        public val WITHOUT: StepBinding = object : StepBinding {
            override suspend fun challenge(action: StepAction) = StepResponse.NotBound
            override suspend fun release(challenge: String, signature: ByteArray) = StepResponse.Free
        }
    }
}
