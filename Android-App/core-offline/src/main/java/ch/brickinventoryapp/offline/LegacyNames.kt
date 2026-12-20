package ch.brickinventoryapp.offline

/**
 * Names this module wrote to disk before the code turned English. They stay as they are: renaming one would orphan
 * the stock of every existing install. Code names them only here, so a new stored name is chosen in English.
 */
internal object LegacyNames {
    /** File of the SQLCipher stock database, and the purpose its key is derived for. */
    const val STOCK_DATABASE = "bestand.db"

    /** Temporary file of the one-time export of a plaintext stock; a stopped export left it under this suffix. */
    const val EXPORT_SUFFIX = ".neu"

    /** The version field inside stored rows. */
    const val ROW_VERSION_FIELD = "fassung"
}
