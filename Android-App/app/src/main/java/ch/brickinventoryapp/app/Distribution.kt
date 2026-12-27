package ch.brickinventoryapp.app

import android.os.Build
import ch.brickinventoryapp.BuildConfig
import ch.brickinventoryapp.model.util.AppVersion

/**
 * Whether the Credential Manager has a passkey provider: in `play` Google Play services bring one to every
 * Android version; in `foss` only the system's own from Android 14 serves.
 */
internal fun passkeysOnDevice(distribution: String, sdk: Int): Boolean =
    distribution != "foss" || sdk >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE

/** The running version; `foss` comes as a file nobody updates, so the settings tell its user to look for updates. */
internal val appVersion: AppVersion =
    AppVersion(BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE, storeUpdates = BuildConfig.DISTRIBUTION != "foss")
