package ch.brickinventoryapp.management.ui.screens

import ch.brickinventoryapp.resources.R

// The tiles' words; the codes of their subtitles are worded in core-ui (ServerTextParts.kt).

/** The tile names by their key in the jobs response; an unknown key is shown raw. */
internal fun tileName(key: String): Int? = when (key) {
    "csvImport" -> R.string.mgmt_tile_csvImport
    "blIds" -> R.string.mgmt_tile_blIds
    "boIds" -> R.string.mgmt_tile_boIds
    "instrQueue" -> R.string.mgmt_tile_instrQueue
    "priceJob" -> R.string.mgmt_tile_priceJob
    "imgDl" -> R.string.mgmt_tile_imgDl
    "pdfJobs" -> R.string.mgmt_tile_pdfJobs
    "bricksetRetry" -> R.string.mgmt_tile_bricksetRetry
    else -> null
}
