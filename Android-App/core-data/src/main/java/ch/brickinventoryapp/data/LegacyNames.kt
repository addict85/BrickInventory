package ch.brickinventoryapp.data

/**
 * Names this module wrote to disk before the code turned English: SharedPreferences files and keys, WorkManager
 * fields, file names and the purposes store keys are derived for. Renaming one would lose design, pins, jobs or
 * caches of existing installs, so they stay German; code names them only here, a new stored name is English.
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

    // Files and the purposes their keys are derived for.
    const val PART_LIST_FILE = "teileliste.bin"
    const val PART_LIST_PURPOSE = "teileliste"
    const val INSTRUCTIONS_PURPOSE = "anleitungen"
    const val PREVIEW_FOLDER = "vorschau"
    const val PREVIEW_PURPOSE = "vorschau"
    const val IMAGES_PURPOSE = "bilder"
    const val FILE_NAMES_PURPOSE = "namen"
}
