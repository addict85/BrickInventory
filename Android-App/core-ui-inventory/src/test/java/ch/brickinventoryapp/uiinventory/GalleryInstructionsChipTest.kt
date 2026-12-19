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
 * „0 Anleitungen“ leads nowhere: the chip appears with the first instruction, as the web app's tile does.
 * Figures stay at 0, they belong to every collection.
 *
 * Counter-check: the `if (stats.totalInstructions > 0)` in GalleryMetrics removed → red “without
 * instructions …” (the chip „0 Anleitungen“ is there).
 */
@RunWith(RobolectricTestRunner::class)
class GalleryInstructionsChipTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context get() = ApplicationProvider.getApplicationContext()

    private fun label(n: Int) = ctx.resources.getQuantityString(R.plurals.gallery_stat_instructions, n, n.toString())

    @Test
    fun `without instructions the chip stays away, with one it shows`() {
        var instructions by mutableIntStateOf(0)
        compose.setContent {
            BrickInventoryManagerTheme {
                GalleryMetrics(
                    MetricsView(
                        totalSets = 2,
                        totalQuantity = 3,
                        totalInstructions = instructions,
                        totalParts = 10,
                        totalMinifigs = 0,
                    )
                )
            }
        }
        compose.onAllNodesWithText(label(0), substring = true, useUnmergedTree = true).assertCountEquals(0)
        compose.onAllNodesWithText(ctx.resources.getQuantityString(R.plurals.gallery_stat_minifigs, 0, "0"), useUnmergedTree = true)
            .assertCountEquals(1)
        instructions = 3
        compose.waitForIdle()
        compose.onAllNodesWithText(label(3), useUnmergedTree = true).assertCountEquals(1)
    }
}
