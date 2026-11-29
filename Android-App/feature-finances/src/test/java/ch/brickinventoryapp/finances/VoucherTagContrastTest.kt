package ch.brickinventoryapp.finances

import androidx.activity.ComponentActivity
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import ch.brickinventoryapp.finances.ui.screens.voucherTagColors
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.ui.theme.contrast
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The balance tag on a voucher („Stand vom …“) is small print on its own ground: at least 7:1
 * in every design, light and dark, as the colors the theme really hands out.
 *
 * Counter-check (counter-checks/voucher-tag-muted-text.patch): the text back to onSurfaceVariant →
 * red “the balance tag reads at seven to one in every design” (all designs between 5.2 and 6.9).
 */
@RunWith(RobolectricTestRunner::class)
class VoucherTagContrastTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun `the balance tag reads at seven to one in every design`() {
        val ratios = mutableMapOf<String, Float>()
        compose.setContent {
            for (design in Design.entries) for (dark in listOf(false, true)) {
                BrickInventoryManagerTheme(theme = design, dark = dark) {
                    val (ground, ink) = voucherTagColors(MaterialTheme.colorScheme)
                    ratios["$design${if (dark) " dark" else ""}"] = contrast(ink, ground)
                }
            }
        }
        compose.waitForIdle()
        assertEquals(Design.entries.size * 2, ratios.size)
        assertEquals("below 7:1", emptyMap<String, Float>(), ratios.filterValues { it < 7f })
    }
}
