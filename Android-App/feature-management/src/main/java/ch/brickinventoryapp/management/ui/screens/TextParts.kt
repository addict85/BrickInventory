package ch.brickinventoryapp.management.ui.screens

import android.content.res.Resources
import androidx.annotation.PluralsRes
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalResources
import ch.brickinventoryapp.model.domain.TextPartView
import ch.brickinventoryapp.resources.R

// The server sends management sentences as codes (TextPart in Web-App/src/contract/management.ts), so the
// words live here and in the web locales, in the reader's language. An unknown code from a newer server
// shows as itself rather than vanishing.

/** The tile names by their key in the jobs response; an unknown key is shown raw. */
internal fun tileName(key: String): Int? = when (key) {
    "csvImport" -> R.string.mgmt_tile_csvImport
    "blIds" -> R.string.mgmt_tile_blIds
    "instrQueue" -> R.string.mgmt_tile_instrQueue
    "priceJob" -> R.string.mgmt_tile_priceJob
    "imgDl" -> R.string.mgmt_tile_imgDl
    "pdfJobs" -> R.string.mgmt_tile_pdfJobs
    "bricksetRetry" -> R.string.mgmt_tile_bricksetRetry
    else -> null
}

/** The parts joined with " · ", or null without any. */
@Composable
internal fun partsText(parts: List<TextPartView>): String? {
    val res = LocalResources.current
    return parts.takeIf { it.isNotEmpty() }?.joinToString(" · ") { p ->
        (if (p.holding) res.getString(R.string.mgmt_part_holding) + " " else "") + partText(res, p)
    }
}

internal fun partText(res: Resources, p: TextPartView): String {
    fun n(key: String) = p.values[key]?.toDoubleOrNull()?.toInt() ?: 0
    // Counts outside the plurals go in as text (%s): Lint reads "%d word" as a missing plural, and
    // "3 / 5 loaded" reads the same for one and many.
    fun s(key: String) = p.values[key].orEmpty()
    fun plural(@PluralsRes id: Int, vararg more: Any) = res.getQuantityString(id, n("n"), n("n"), *more)
    return when (p.code) {
        "part_mapped" -> res.getString(R.string.mgmt_part_part_mapped, s("n"), s("total"))
        "all_mapped" -> if (n("n") == 0) res.getString(R.string.mgmt_part_nothing_to_map) else plural(R.plurals.mgmt_part_all_mapped)
        "pending" -> res.getString(R.string.mgmt_part_pending, s("n"))
        "all_done" -> res.getString(R.string.mgmt_part_all_done)
        "none_pending" -> res.getString(R.string.mgmt_part_none_pending)
        "retry_ready" -> plural(R.plurals.mgmt_part_retry_ready, n("w"))
        "wait_tomorrow" -> plural(R.plurals.mgmt_part_wait_tomorrow)
        "images_loading" -> plural(R.plurals.mgmt_part_images_loading)
        "images_open" -> plural(R.plurals.mgmt_part_images_open)
        "imgs_cached" -> if (n("n") == 0) res.getString(R.string.mgmt_part_none_images) else plural(R.plurals.mgmt_part_imgs_cached)
        "catalog_queue" -> plural(R.plurals.mgmt_part_catalog_queue)
        "never_ran" -> res.getString(R.string.mgmt_part_never_ran)
        "no_run" -> res.getString(R.string.mgmt_part_no_run, s("min"))
        "new_search" -> res.getString(R.string.mgmt_part_new_search)
        "reloaded" -> res.getString(R.string.mgmt_part_reloaded, s("n"), s("total"))
        "pdf_running" -> plural(R.plurals.mgmt_part_pdf_running)
        "pdf_ready" -> plural(R.plurals.mgmt_part_pdf_ready)
        "no_active" -> res.getString(R.string.mgmt_part_no_active)
        "starting" -> res.getString(R.string.monitoring_starting)
        "updated_errors" -> res.getString(R.string.mgmt_part_updated_errors, s("upd"), s("err"), s("sec"))
        "percent" -> res.getString(R.string.mgmt_part_percent, s("pct"))
        "megabytes" -> res.getString(R.string.mgmt_part_megabytes, s("mb"))
        "instruction_pending" -> res.getString(R.string.mgmt_part_instruction_pending, s("set"), s("n"))
        "images_found" -> res.getString(R.string.mgmt_part_images_found, s("sets"), s("parts"), s("figs"))
        "loaded" -> res.getString(R.string.mgmt_part_loaded, s("n"), s("total"))
        "images_all_cached" -> res.getString(R.string.mgmt_part_images_all_cached)
        "text" -> s("text")
        else -> p.code
    }
}
