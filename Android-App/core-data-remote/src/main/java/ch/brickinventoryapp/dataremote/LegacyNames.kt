package ch.brickinventoryapp.dataremote

/**
 * Names the device stores and sign-out jobs wrote to disk before the code turned English: SharedPreferences
 * files and keys and WorkManager fields. Renaming one would lose design, pins or jobs of existing installs,
 * so they stay German; code names them only here, a new stored name is English.
 */
internal object LegacyNames {
    const val DEVICE_MIRROR_FILE = "design_spiegel"

    // Trust entries (DeviceTrust).
    const val ENABLED_MARKER = "an"
    const val USER_CA = "nutzer_ca"
    const val USER_CA_SECRET = "nutzer_ca_geheim"
    const val USER_CA_OFF_APPLIED = "nutzer_ca_aus_angewandt"
    const val PIN_SECRET_PREFIX = "pin_geheim:"
    const val TRUST_ADOPTED = "vertrauen_uebernommen"
    const val TRUST_SEAL = "vertrauen_siegel"

    // Design mirror.
    const val DARK_AFTER_SYSTEM = "dunkel_nach_system"
    const val BRIGHTNESS = "helligkeit"
    const val SYSTEM_COLORS = "systemfarben"
    const val PREVIEW_HIDE = "vorschau_verbergen"
    const val LANGUAGE = "sprache"
    const val WIDGET_VALUES = "widget_werte"
    const val WIDGET_STATUS = "widget_stand"
    const val REDEMPTION_FAILED = "entwertung_gescheitert"
    const val REDEMPTION_FAILED_SECRET = "entwertung_gescheitert_geheim"
    const val DETAIL_BINDING = "angabe:"

    // Sign-out jobs (WorkManager input data and their ciphertext binding).
    const val REDEMPTION_JOB_BINDING = "entwertungsauftrag"
    const val REDEMPTION_JOB = "auftrag_geheim"
    const val REDEMPTION_TOKEN = "token_geheim"
    const val REDEMPTION_ORIGIN = "herkunft"
    const val REDEMPTION_CHANNEL = "abmeldung"
}
