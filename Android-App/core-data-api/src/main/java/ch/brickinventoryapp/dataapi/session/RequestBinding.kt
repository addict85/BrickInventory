package ch.brickinventoryapp.dataapi.session

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow

/**
 * Binds a fresh access to the device's request key, so a copied token opens nothing without the device. The server
 * accepts the key only in the first minutes after signing in, so the binding retries within that window and reports
 * when it ran out.
 */
public interface RequestBinding {
    public fun afterSignIn()

    /** Read when shown: the window can run out while nothing happens on the device. */
    public fun state(): BindingState

    /** Each binding the server refused for good, once and as it happens: the person should hear it at the sign-in. */
    public val refusals: Flow<BindingState>

    public companion object {
        public val NONE: RequestBinding = object : RequestBinding {
            override fun afterSignIn() = Unit
            override fun state(): BindingState = BindingState.NONE
            override val refusals: Flow<BindingState> = emptyFlow()
        }
    }
}

public enum class BindingState {
    /** Bound, or nothing to bind (signed out). */
    NONE,

    /** Still within the server's window; attempts go on. */
    PENDING,

    /** The window passed without the server taking the key: only a new sign-in binds this device. */
    FAILED,

    /** This device cannot prove its key: a new sign-in changes nothing, only the server's operator can allow it. */
    REFUSED_DEVICE,

    /** The server does not know this build of the app; its operator can add the certificate. */
    REFUSED_APP,

    /** The server asks for a newer Android security patch than this device has. */
    REFUSED_PATCH,
}
