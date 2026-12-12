package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.screens.WantedItemRow
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * A wanted item without market price says so where the price would stand, as on the web,
 * not as a fourth item in the metadata line.
 *
 * Counter-check (seen red 02.12.2026): „Kein Marktpreis“ appended to the metadata line again →
 * red “a missing market price stands in the price slot …” (no node with only that text).
 */
@RunWith(RobolectricTestRunner::class)
class WantedRowPriceTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    @Test
    fun `a missing market price stands in the price slot, right of the set number`() {
        val images = coil3.ImageLoader.Builder(ctx).build()
        compose.setContent {
            BrickInventoryManagerTheme {
                Box(Modifier.width(380.dp)) {
                    WantedItemRow(
                        WantedItemView(setNumber = "75192-1", name = "Millennium Falcon", year = 2017),
                        serverUrl = "",
                        imageLoader = images,
                        chosen = false,
                        onOpen = {}
                    )
                }
            }
        }
        val none = compose.onNodeWithText(ctx.getString(R.string.gallery_card_no_market), useUnmergedTree = true)
            .fetchSemanticsNode().boundsInRoot
        val number = compose.onNodeWithText("75192-1", substring = true, useUnmergedTree = true)
            .fetchSemanticsNode().boundsInRoot
        assertTrue(
            "price slot ($none) right of and below the metadata ($number)",
            none.left > number.left && none.top >= number.bottom
        )
    }
}
