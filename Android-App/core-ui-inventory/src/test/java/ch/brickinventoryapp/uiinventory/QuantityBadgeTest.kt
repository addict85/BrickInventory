package ch.brickinventoryapp.uiinventory

import ch.brickinventoryapp.uiinventory.ui.quantityFromSet
import ch.brickinventoryapp.uiinventory.ui.quantityManual
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The quantity badge on a tile faces the same way everywhere.
 *
 * ── Which notation applies where ─────────────────────────────────────────────
 *
 * Not guessed, but read from the web app. There, the rule is unambiguous:
 *
 *     man-tile   → <span class="qbadge">×N</span>    manually captured
 *     part-card  → <div class="part-qty">N×</div>    from a set
 *
 * (`public/js/minifigs.js` lines 327 and 486 for the manual tiles,
 * `public/js/parts.js` line 300 and `minifigs.js` line 272 for the ones from
 * sets.) Of the app's four places, exactly ONE matched this rule.
 *
 * The text resource `minifigs_qty_badge` is gone, without a replacement: „%1$d×“ stood
 * identical in both languages. An arithmetic symbol is not a sentence, and the
 * eleven other quantity figures in the app also write it in directly.
 */
class QuantityBadgeTest {

    // Counter-checks: quantityFromSet() reverted to "$menge×" → red;
    // quantityManual() to "$menge×" → red.
    @Test
    fun `the quantity stands everywhere as a symbol before the number`() {
        assertEquals("×3", quantityManual(3))
        assertEquals("×3", quantityFromSet(3))
    }
}
