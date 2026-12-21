package ch.brickinventoryapp.data

/**
 * Names this module wrote to disk before the code turned English: file names and the purposes store keys are
 * derived for. Renaming one would lose caches and part lists of existing installs, so they stay German; code
 * names them only here, a new stored name is English. The device stores' names lie in core-data-remote.
 */
internal object LegacyNames {
    // Files and the purposes their keys are derived for.
    const val PART_LIST_FILE = "teileliste.bin"
    const val PART_LIST_PURPOSE = "teileliste"
    const val INSTRUCTIONS_PURPOSE = "anleitungen"
    const val PREVIEW_FOLDER = "vorschau"
    const val PREVIEW_PURPOSE = "vorschau"
    const val IMAGES_PURPOSE = "bilder"
    const val FILE_NAMES_PURPOSE = "namen"
}
