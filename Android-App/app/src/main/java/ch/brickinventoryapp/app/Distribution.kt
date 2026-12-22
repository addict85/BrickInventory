package ch.brickinventoryapp.app

import android.os.Build

/**
 * Whether the Credential Manager has a passkey provider: in `play` Google Play services bring one to every
 * Android version; in `foss` only the system's own from Android 14 serves.
 */
internal fun passkeysOnDevice(distribution: String, sdk: Int): Boolean =
    distribution != "foss" || sdk >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
