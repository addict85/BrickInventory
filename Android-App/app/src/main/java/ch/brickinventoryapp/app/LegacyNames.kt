package ch.brickinventoryapp.app

/**
 * Names the app module wrote to disk or the Keystore before the code turned English. Renaming one would reset the
 * app lock, orphan its seal key or start a second widget job on existing installs, so they stay German; code names
 * them only here, and a new stored name is chosen in English.
 */
internal object LegacyNames {
    // App lock (AppLockStore, KeystoreLockSeal).
    const val APP_LOCK_FILE = "app_sperre"
    const val APP_LOCK_MINUTES = "minuten"
    const val APP_LOCK_BACKGROUND_SINCE = "hintergrund_seit"
    const val APP_LOCK_LOCKED = "gesperrt"
    const val APP_LOCK_BACKGROUND_BOOT = "hintergrund_geraetestart"
    const val APP_LOCK_SEAL = "siegel"
    const val APP_LOCK_SEAL_ALIAS = "app_sperre_siegel"

    // Widget: unique WorkManager job and the stored currency field.
    const val WIDGET_WORK = "sammlungs-widget"
    const val WIDGET_CURRENCY_FIELD = "waehrung"
}
