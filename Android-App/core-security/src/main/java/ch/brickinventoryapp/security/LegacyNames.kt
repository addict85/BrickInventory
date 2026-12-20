package ch.brickinventoryapp.security

/**
 * Names this module wrote to disk or the Keystore before the code turned English: key files, aliases and the
 * bindings keys are derived for. Renaming one would orphan every token, pin and store of existing installs, so
 * they stay German; code names them only here, and a new stored name is chosen in English.
 */
internal object LegacyNames {
    const val TOKEN_ALIAS_UNLOCKED = "brickinventory_auth_token_entsperrt"
    const val LOCKED_ALIAS_SUFFIX = "_sperre"

    const val STORE_KEY_FILE = "ablage.schluessel"
    const val STORE_ALIAS = "brickinventory_ablage"
    const val STORE_ALIAS_UNLOCKED = "brickinventory_ablage_entsperrt"

    const val TRUST_KEY_FILE = "vertrauen.schluessel"
    const val TRUST_ALIAS = "brickinventory_vertrauen"
    const val TRUST_PURPOSE = "vertrauen"
    const val DETAILS_KEY_FILE = "angaben.schluessel"
    const val DETAILS_ALIAS = "brickinventory_angaben_entsperrt"
    const val DETAILS_PURPOSE = "angaben"

    /** Bindings inside [TrustCipher]: ciphertext AAD, seal and entry-name keys. */
    const val TRUST_BINDING = "vertrauen:"
    const val SEAL_BINDING = "siegel"
    const val DETAIL_BINDING = "angabe:"
    const val NAME_BINDING = "namen"
}
