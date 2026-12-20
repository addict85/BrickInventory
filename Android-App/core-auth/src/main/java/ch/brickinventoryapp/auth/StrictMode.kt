package ch.brickinventoryapp.auth

import kotlinx.coroutines.flow.StateFlow

/**
 * The strict app lock as settings sees it: on, the local data key also needs a recent fingerprint or screen
 * lock. Here as an interface: the Keystore part lives in core-security, which the UI modules do not reach.
 */
public interface StrictMode {
    public val enabled: StateFlow<Boolean>

    /** Asks for the fingerprint or screen lock, then switches; [enabled] shows what took effect. */
    public fun request(on: Boolean)

    /** An existing install that never chose: the mode is offered once, prominently, instead of only in settings. */
    public val offered: StateFlow<Boolean>

    /** Answers the offer for good; yes goes on to [request]. */
    public fun answerOffer(turnOn: Boolean)
}
