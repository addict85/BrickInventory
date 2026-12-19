package ch.brickinventoryapp.auth

/**
 * Whether the strict lock is on and whether the data key currently needs a fresh authentication. An interface,
 * so the activity's foreground handling does not name core-security outside the app's wiring.
 */
public interface StrictDataState {
    public fun enabled(): Boolean

    public fun locked(): Boolean
}
