package ch.brickinventoryapp.state.ui.viewmodel

import ch.brickinventoryapp.model.outcome.Outcome

/**
 * Texts and error messages for the extracted ViewModels.
 *
 * An interface instead of the Context, so a ViewModel can be built and run without a device: the test
 * supplies an implementation that returns the resource number. The implementation for the device is AppTexts.
 */
public interface Texts {
    public fun text(id: Int, vararg args: Any?): String
    public fun quantity(id: Int, count: Int, vararg args: Any?): String
    /** For error fields in forms — there, „nothing to say“ is not an answer. */
    public fun message(error: Outcome.Failure): String
    /** Null means: the session layer has already reported the error. */
    public fun messageForSnackbar(error: Outcome.Failure): String? =
        if (reportsTheSessionLayer(error is Outcome.Failure.Rejected, loggedIn())) null else message(error)
    /** Is there a token? The same source the interceptor reads. */
    public fun loggedIn(): Boolean
}

/**
 * A 401 that reaches the UI while signed in is already handled by the session layer (sign-out on expiry,
 * retry in the sign-in race), so the screen stays silent. Not signed in means a sign-in attempt, where the
 * server's own sentence is the right one. A UI rule, so it lives with the texts, not in the network layer.
 */
internal fun reportsTheSessionLayer(unauthorized: Boolean, loggedIn: Boolean): Boolean =
    unauthorized && loggedIn
