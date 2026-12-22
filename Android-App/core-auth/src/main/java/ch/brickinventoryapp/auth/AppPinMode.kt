package ch.brickinventoryapp.auth

import ch.brickinventoryapp.model.util.PinOutcome
import kotlinx.coroutines.flow.StateFlow

/**
 * The app PIN as the UI sees it: for devices without a screen lock, a PIN that also wraps the local data key.
 * An interface for the same reason as [StrictMode]: the key part lives in core-security.
 */
public interface AppPinMode {
    public val enabled: StateFlow<Boolean>

    /** On and not entered since the app last left the front: the app shows only the PIN screen. */
    public val locked: StateFlow<Boolean>

    public suspend fun unlock(pin: String): PinOutcome

    public suspend fun turnOn(pin: String, repeated: String): PinOutcome

    public suspend fun turnOff(pin: String): PinOutcome

    /** The app left the front: the PIN key and the stores leave memory. */
    public fun lockNow()
}
