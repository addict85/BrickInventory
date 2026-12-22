package ch.brickinventoryapp.model.util

/** What one try with the app PIN came to; the UI words each case, the security module decides it. */
public sealed interface PinOutcome {
    /** Right PIN: the store key is open (or the PIN set or removed). */
    public data object Ok : PinOutcome

    /** Wrong PIN; [remaining] tries are left before the local data is erased. */
    public data class Wrong(val remaining: Int) : PinOutcome

    /** Too many wrong tries in a row: the next one is accepted after [seconds]. */
    public data class Wait(val seconds: Long) : PinOutcome

    /** The last try failed: the local data was erased and the session ends. */
    public data object Exhausted : PinOutcome

    /** Not a PIN of the required form (digits, length), or the two entries differ. */
    public data object Invalid : PinOutcome
}
