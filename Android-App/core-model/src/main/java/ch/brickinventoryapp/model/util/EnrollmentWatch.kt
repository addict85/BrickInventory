package ch.brickinventoryapp.model.util

/**
 * Was a fingerprint or face enrolled since the screen lock last confirmed? The Keystore does not say so for a key
 * that also accepts the screen lock, so the app watches with a key of its own (core-security). Plain Kotlin, so the
 * app lock (core-auth) and the strict lock (core-security) share it without knowing each other.
 */
public interface EnrollmentWatch {
    /** True until [confirmed]: from now on only the screen lock counts, not biometrics. */
    public fun changed(): Boolean

    /** The screen lock (not biometrics) has just confirmed: today's enrolment is the new baseline. */
    public fun confirmed()
}
