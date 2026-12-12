package ch.brickinventoryapp.model.util

/**
 * Is the device currently locked? On the device the KeyguardManager, in the test a value. Plain Kotlin,
 * so the vault (core-security) and the widget (app) share it without the app naming core-security.
 */
public fun interface DeviceLock {
    public fun locked(): Boolean
}
