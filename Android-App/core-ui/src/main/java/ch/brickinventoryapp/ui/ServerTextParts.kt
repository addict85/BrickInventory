package ch.brickinventoryapp.ui

import android.content.res.Resources
import androidx.annotation.PluralsRes
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalResources
import ch.brickinventoryapp.model.domain.TextPartView
import ch.brickinventoryapp.resources.R

// The server sends job and startup sentences as codes (TextPart in Web-App/src/jobQueue/jobs.ts), so the
// words live here and in the web locales, in the reader's language. Here and not in one area: the start
// screen and the monitor show the same catalog steps. An unknown code from a newer server shows as itself.

/** The parts joined with " · ", or null without any. */
@Composable
public fun partsText(parts: List<TextPartView>): String? {
    val res = LocalResources.current
    return parts.takeIf { it.isNotEmpty() }?.joinToString(" · ") { p ->
        (if (p.holding) res.getString(R.string.mgmt_part_holding) + " " else "") + partText(res, p)
    }
}

public fun partText(res: Resources, p: TextPartView): String {
    fun n(key: String) = p.values[key]?.toDoubleOrNull()?.toInt() ?: 0

    // Counts outside the plurals go in as text (%s): Lint reads "%d word" as a missing plural, and
    // "3 / 5 loaded" reads the same for one and many.
    fun s(key: String) = p.values[key].orEmpty()
    fun plural(@PluralsRes id: Int, vararg more: Any) = res.getQuantityString(id, n("n"), n("n"), *more)
    fun count(@PluralsRes id: Int, key: String) = res.getQuantityString(id, n(key), n(key))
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
        "images_found" -> res.getString(
            R.string.mgmt_part_images_found,
            count(R.plurals.mgmt_images_sets, "sets"),
            count(R.plurals.mgmt_images_parts, "parts"),
            count(R.plurals.mgmt_images_figs, "figs")
        )
        "loaded" -> res.getString(R.string.mgmt_part_loaded, s("n"), s("total"))
        "images_all_cached" -> res.getString(R.string.mgmt_part_images_all_cached)
        "image_pass" -> res.getString(R.string.mgmt_part_image_pass, s("total"), s("fetched"), s("preview"), s("skipped"))
        "image_not_loaded" -> res.getString(R.string.mgmt_part_image_not_loaded, s("n"))
        "image_no_preview" -> res.getString(R.string.mgmt_part_image_no_preview, s("n"))
        "image_known_missing" -> res.getString(R.string.mgmt_part_image_known_missing, s("n"))
        "image_without_number" -> res.getString(R.string.mgmt_part_image_without_number, s("n"))
        "image_set_aside" -> res.getString(R.string.mgmt_part_image_set_aside, s("n"))
        "image_without_entry" -> res.getString(R.string.mgmt_part_image_without_entry, s("n"))
        "cloudflare_wait" -> res.getString(R.string.mgmt_part_cloudflare_wait, s("min"), s("attempt"))
        "cloudflare_tomorrow" -> res.getString(R.string.mgmt_part_cloudflare_tomorrow)
        "csv_colors" -> res.getString(R.string.startup_step_csv_colors)
        "csv_part_categories" -> res.getString(R.string.startup_step_csv_part_categories)
        "csv_parts" -> res.getString(R.string.startup_step_csv_parts)
        "csv_sets" -> res.getString(R.string.startup_step_csv_sets)
        "csv_themes" -> res.getString(R.string.startup_step_csv_themes)
        "csv_inventories" -> res.getString(R.string.startup_step_csv_inventories)
        "csv_inventory_parts" -> res.getString(R.string.startup_step_csv_inventory_parts)
        "csv_inventory_minifigs" -> res.getString(R.string.startup_step_csv_inventory_minifigs)
        "csv_downloading" -> res.getString(R.string.startup_step_csv_downloading)
        "csv_importing" -> res.getString(R.string.startup_step_csv_importing)
        "csv_rows" -> res.getString(R.string.startup_step_csv_rows, s("k"))
        "catalog_loading" -> res.getString(R.string.startup_step_catalog_loading)
        "catalog_not_loaded" -> res.getString(R.string.startup_step_catalog_not_loaded)
        "ready_cached" -> res.getString(R.string.startup_step_ready_cached)
        "ready" -> res.getString(R.string.startup_step_ready)
        "db_init" -> res.getString(R.string.startup_step_db_init)
        "text" -> s("text")
        else -> p.code
    }
}
