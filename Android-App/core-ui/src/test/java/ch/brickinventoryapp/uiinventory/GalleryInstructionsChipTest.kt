package ch.brickinventoryapp.uiinventory

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uiinventory.gallery.GalleryMetrics
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * „0 Anleitungen“ and „0 Minifiguren“ lead nowhere: each chip appears with its first entry, as the web
 * app's tiles do (docs/ui-glossary.md).
 *
 * Counter-checks: the `if (stats.totalInstructions > 0)` in GalleryMetrics removed → red “without
 * instructions …” (the chip „0 Anleitungen“ is there); the same for `totalMinifigs` → red at the
 * figures' count (the chip „0 Minifiguren“ is there).
 */
@RunWith(RobolectricTestRunner::class)
class GalleryInstructionsChipTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context get() = ApplicationProvider.getApplicationContext()

    private fun label(n: Int) = ctx.resources.getQuantityString(R.plurals.gallery_stat_instructions, n, n.toString())

    private fun figuresLabel(n: Int) = ctx.resources.getQuantityString(R.plurals.gallery_stat_minifigs, n, n.toString())

    @Test
    fun `without instructions or figures the chips stay away, with one they show`() {
        var instructions by mutableIntStateOf(0)
        var figures by mutableIntStateOf(0)
        compose.setContent {
            BrickInventoryManagerTheme {
                GalleryMetrics(
                    MetricsView(
                        totalSets = 2,
                        totalQuantity = 3,
                        totalInstructions = instructions,
                        totalParts = 10,
                        totalMinifigs = figures,
                    )
                )
            }
        }
        compose.onAllNodesWithText(label(0), substring = true, useUnmergedTree = true).assertCountEquals(0)
        compose.onAllNodesWithText(figuresLabel(0), useUnmergedTree = true).assertCountEquals(0)
        instructions = 3
        figures = 2
        compose.waitForIdle()
        compose.onAllNodesWithText(label(3), useUnmergedTree = true).assertCountEquals(1)
        compose.onAllNodesWithText(figuresLabel(2), useUnmergedTree = true).assertCountEquals(1)
    }
}
