package ch.brickinventoryapp.ui

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.domain.TextPartView
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The image run and the instruction loader report their progress as codes; the app words them
 * like the web app (`monitor.sub.*`) instead of showing the bare code.
 *
 * Counter-checks (measured red, Robolectric):
 *   A  the "image_pass" branch removed from partText() → red “the image pass reads as a sentence”
 *   B  the "cloudflare_wait" branch removed → red “the Cloudflare wait names minutes and attempt”
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "de-rCH")
class ImagePassPartsTest {

    private val res = ApplicationProvider.getApplicationContext<Context>().resources

    private fun text(code: String, vararg values: Pair<String, String>) = partText(res, TextPartView(code, values.toMap()))

    @Test
    fun `the image pass reads as a sentence`() {
        assertEquals(
            "12 bearbeitet: 7 geladen, 3 Vorschau erzeugt, 2 bereits vorhanden",
            text("image_pass", "total" to "12", "fetched" to "7", "preview" to "3", "skipped" to "2"),
        )
        assertEquals("4 ohne Katalogeintrag", text("image_without_entry", "n" to "4"))
    }

    @Test
    fun `the Cloudflare wait names minutes and attempt`() {
        assertEquals("Cloudflare-Sperre: 15 min warten (Versuch 2)", text("cloudflare_wait", "min" to "15", "attempt" to "2"))
        assertEquals("Cloudflare-Sperre: bis morgen pausiert", text("cloudflare_tomorrow"))
    }
}
