package ch.brickinventoryapp.ui

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.domain.TextPartView
import ch.brickinventoryapp.ui.testing.createComposeRule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The server sends job and start-up sentences as codes with values; the words come from the app's resources in the
 * reader's language. Every code the server knows becomes a sentence with its values filled in, a count of zero says
 * „nothing“ instead of „0“, and an unknown code from a newer server shows as itself.
 *
 * Counter-checks:
 *   A  partText() without the branch for „cloudflare_wait“ → red „every code the server sends becomes a sentence …“
 *   B  „all_mapped“ without the zero case → red „a count of zero says nothing …“
 *   C  partsText() dropping the holding prefix → red „parts are joined, a holding part says so“
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH")
class ServerTextPartsTest {

    @get:Rule
    val compose = createComposeRule()

    private val res = ApplicationProvider.getApplicationContext<Context>().resources

    /** Every value a code may carry, each a different number so a mix-up shows. */
    private val values = mapOf(
        "n" to "3", "total" to "41", "w" to "2", "min" to "17", "upd" to "5", "err" to "6", "sec" to "29", "pct" to "64",
        "mb" to "12", "set" to "10305", "sets" to "7", "parts" to "8", "figs" to "9", "fetched" to "11", "preview" to "13",
        "skipped" to "14", "attempt" to "15", "k" to "250", "text" to "freier Satz",
    )

    /** The codes of TextPart in the web app's job queue, and the values each of them shows. */
    private val codes = mapOf(
        "part_mapped" to listOf("3", "41"), "all_mapped" to listOf("3"), "pending" to listOf("3"), "all_done" to listOf(),
        "none_pending" to listOf(), "retry_ready" to listOf("3"), "wait_tomorrow" to listOf("3"), "images_loading" to listOf("3"),
        "images_open" to listOf("3"), "imgs_cached" to listOf("3"), "catalog_queue" to listOf("3"), "never_ran" to listOf(),
        "no_run" to listOf("17"), "new_search" to listOf(), "reloaded" to listOf("3", "41"), "pdf_running" to listOf("3"),
        "pdf_ready" to listOf("3"), "no_active" to listOf(), "starting" to listOf(), "updated_errors" to listOf("5", "6", "29"),
        "percent" to listOf("64"), "megabytes" to listOf("12"), "instruction_pending" to listOf("10305", "3"),
        "images_found" to listOf("7", "8", "9"), "loaded" to listOf("3", "41"), "images_all_cached" to listOf(),
        "image_pass" to listOf("41", "11", "13", "14"), "image_not_loaded" to listOf("3"), "image_no_preview" to listOf("3"),
        "image_known_missing" to listOf("3"), "image_without_number" to listOf("3"), "image_set_aside" to listOf("3"),
        "image_without_entry" to listOf("3"), "cloudflare_wait" to listOf("17", "15"), "cloudflare_tomorrow" to listOf(),
        "csv_colors" to listOf(), "csv_part_categories" to listOf(), "csv_parts" to listOf(), "csv_sets" to listOf(),
        "csv_themes" to listOf(), "csv_inventories" to listOf(), "csv_inventory_parts" to listOf(),
        "csv_inventory_minifigs" to listOf(), "csv_downloading" to listOf(), "csv_importing" to listOf(), "csv_rows" to listOf("250"),
        "catalog_loading" to listOf(), "catalog_not_loaded" to listOf(), "ready_cached" to listOf(), "ready" to listOf(),
        "db_init" to listOf(), "text" to listOf("freier Satz"),
    )

    @Test
    fun `every code the server sends becomes a sentence with its values`() {
        val sentences = codes.map { (code, shown) ->
            val sentence = partText(res, TextPartView(code, values))
            assertFalse("$code shows as its code", sentence == code || sentence.isBlank())
            assertFalse("$code leaves a placeholder: $sentence", PLACEHOLDER.containsMatchIn(sentence))
            shown.forEach { assertTrue("$code without $it: $sentence", it in sentence) }
            sentence
        }
        assertEquals("two codes share a sentence", sentences.size, sentences.toSet().size)
    }

    @Test
    fun `a count of zero says nothing, an unknown code shows as itself`() {
        val zero = mapOf("n" to "0")
        assertFalse("0" in partText(res, TextPartView("all_mapped", zero)))
        assertFalse("0" in partText(res, TextPartView("imgs_cached", zero)))
        assertEquals("1 zugeordnet", partText(res, TextPartView("all_mapped", mapOf("n" to "1.0"))))
        assertEquals("brand_new_step", partText(res, TextPartView("brand_new_step", values)))
    }

    @Test
    fun `parts are joined, a holding part says so`() {
        var joined: String? = "unset"
        var none: String? = "unset"
        compose.setContent {
            joined = partsText(listOf(TextPartView("percent", values), TextPartView("pending", values, holding = true)))
            none = partsText(emptyList())
        }
        compose.waitForIdle()
        val holding = res.getString(ch.brickinventoryapp.resources.R.string.mgmt_part_holding)
        val expected = partText(res, TextPartView("percent", values)) + " · " + holding + " " +
            partText(res, TextPartView("pending", values))
        assertEquals(expected, joined)
        assertNull(none)
    }

    private companion object {
        val PLACEHOLDER = Regex("%(\\d+\\$)?[sd]")
    }
}
