package ch.brickinventoryapp.dataapi.session

/**
 * Binds a fresh access to the device's request key, so a copied token opens nothing without the device. The server
 * accepts the key only in the first minutes after signing in, so the binding retries within that window and reports
 * when it ran out.
 */
public interface RequestBinding {
    public fun afterSignIn()

    /** Read when shown: the window can run out while nothing happens on the device. */
    public fun state(): BindingState

    public companion object {
        public val NONE: RequestBinding = object : RequestBinding {
            override fun afterSignIn() = Unit
            override fun state(): BindingState = BindingState.NONE
        }
    }
}

public enum class BindingState {
    /** Bound, or nothing to bind (signed out, device without attestation). */
    NONE,

    /** Still within the server's window; attempts go on. */
    PENDING,

    /** The window passed without the server taking the key: only a new sign-in binds this device. */
    FAILED,
}
