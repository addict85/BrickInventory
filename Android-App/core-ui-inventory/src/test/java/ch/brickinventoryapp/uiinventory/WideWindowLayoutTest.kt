package ch.brickinventoryapp.uiinventory

import android.content.Context
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.Icon
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.Tab
import ch.brickinventoryapp.ui.components.TabSidebar
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uiinventory.ui.SearchWithFilter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A tablet in landscape: the side bar's targets stand in the middle of its height, and the search bar's
 * buttons end where the grid below ends instead of floating after the capped field.
 *
 * Counter-checks (each alone, seen red):
 *   TabSidebar without `verticalArrangement = Arrangement.Center` → red “the side bar's targets are centred …”
 *   SearchAndButtons back to `Arrangement.Start` → red “the buttons end at the bar's right edge …”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w1280dp-h800dp-land-xhdpi")
class WideWindowLayoutTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    @Test
    fun `the side bar's targets are centred in its height`() {
        val names = listOf("Eins", "Zwei", "Drei")
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                Box(Modifier.height(800.dp).testTag("bar")) {
                    TabSidebar(names.map { Tab(it, { Icon(Icons.Default.Star, null) }, it) }, { it == "Eins" }, {})
                }
            }
        }
        compose.waitForIdle()
        val bar = compose.onNodeWithTag("bar").fetchSemanticsNode().boundsInRoot
        val first = compose.onNodeWithText(names.first(), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        val last = compose.onNodeWithText(names.last(), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        val above = first.top - bar.top
        val below = bar.bottom - last.bottom
        // The icon sits above the first label, so the space above is smaller by about one icon row.
        assertEquals("the side bar's targets are centred (above $above, below $below)", below, above, bar.height * 0.15f)
    }

    @Test
    fun `the buttons end at the bar's right edge on a wide window`() {
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                Box(Modifier.width(1000.dp).testTag("bar")) {
                    SearchWithFilter(value = "", onValue = {}, placeholder = "Suchen", activeFilter = 0, onFilter = {}, onScanNumber = {})
                }
            }
        }
        compose.waitForIdle()
        val bar = compose.onNodeWithTag("bar").fetchSemanticsNode().boundsInRoot
        val scan = compose.onNodeWithContentDescription(ctx.getString(R.string.gallery_scan_barcode), useUnmergedTree = true)
            .fetchSemanticsNode().boundsInRoot
        val gap = (bar.right - scan.right) / ctx.resources.displayMetrics.density
        // The last button's own end padding and touch frame; after the capped field it was 192 dp at 1000 dp.
        assertTrue("the buttons end at the bar's right edge (gap $gap dp)", gap <= END_GAP_DP)
    }
}

/** The scan button's end padding (14 dp) and its touch frame around the icon. */
private const val END_GAP_DP = 32f
