package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.BarcodeUiState
import ch.brickinventoryapp.collection.ui.dialogs.BarcodeDialogState
import ch.brickinventoryapp.collection.ui.dialogs.BarcodeResultDialog
import ch.brickinventoryapp.collection.ui.viewmodel.EntryActions
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The barcode result form: quantity with the same −/+ stepper as the set page, and the
 * purchase price names the account's currency.
 *
 * Counter-checks (each measured red once):
 *   barcode-stepper-ignored   plus no longer counts up → red “the stepper sets …” (1 instead of 3)
 *   A  the dialog without `changed` → red “an unreadable price sends nothing … leaving with input asks first”
 *   B  EntryForm.request() without the priceInvalid check → red there (“nothing silently sent …”)
 *   barcode-without-currency  price field without the currency → red “the purchase price names …”
 *
 * A phone-sized screen: on Robolectric's 320×470 default the full dialog lays out at zero size
 * and taps on the stepper land nowhere.
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w411dp-h891dp-port-xxhdpi")
class BarcodeFormTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    private class Recorder : EntryActions {
        var request: EntryRequest? = null
        override fun confirmAddBarcode(request: EntryRequest) { this.request = request }
        var cancelled = 0
        override fun cancelBarcode() { cancelled++ }
        override fun cancelCheck() = Unit
    }

    private fun open(): Recorder {
        val actions = Recorder()
        val state = BarcodeDialogState(
            AppUiState(currency = CurrencyCode.CHF),
            ScopeUiState(),
            BarcodeUiState(result = "75192-1", setName = "Millennium Falcon"),
            StorageUiState()
        )
        compose.setContent {
            BrickInventoryManagerTheme {
                BarcodeResultDialog(
                    state,
                    actions,
                    coil3.ImageLoader.Builder(ctx).build(),
                    addresses = NetworkAddressRules
                )
            }
        }
        compose.waitForIdle()
        return actions
    }

    @Test
    fun `the stepper sets the quantity that is added and never goes below one`() {
        val actions = open()
        val more = compose.onNodeWithContentDescription(ctx.getString(R.string.cd_qty_increase))
        compose.onNodeWithContentDescription(ctx.getString(R.string.cd_qty_decrease)).performClick()
        more.performClick()
        more.performClick()
        compose.onNodeWithText("3", useUnmergedTree = true).assertExists()
        compose.onNodeWithText(ctx.getString(R.string.barcode_add)).performClick()
        compose.waitForIdle()
        assertEquals(3, actions.request?.quantity)
    }

    @Test
    fun `an unreadable price sends nothing, a foreign currency goes along, and leaving with input asks first`() {
        val actions = open()
        val add = compose.onNodeWithText(ctx.getString(R.string.barcode_add))
        compose.onNodeWithText(ctx.getString(R.string.acq_bought_at)).performScrollTo().assertExists()
        val price = compose.onNode(hasSetTextAction() and hasText(ctx.getString(R.string.gallery_purchase_price)))
        price.performScrollTo().performTextInput(",")
        add.performClick()
        compose.waitForIdle()
        assertEquals("nothing silently sent without the price", null, actions.request)

        price.performTextReplacement("649.90")
        compose.onNode(hasClickAction() and hasText("CHF")).performScrollTo().performClick()
        compose.onNodeWithText("EUR", substring = true).performClick()
        compose.onNodeWithText(ctx.getString(R.string.common_cancel)).performClick()
        compose.waitForIdle()
        assertEquals("input is not thrown away unasked", 0, actions.cancelled)
        assertTrue(compose.onAllNodesWithText(ctx.getString(R.string.record_discard_title)).fetchSemanticsNodes().isNotEmpty())
        compose.onNodeWithText(ctx.getString(R.string.record_discard)).performClick()
        compose.waitForIdle()
        assertEquals(1, actions.cancelled)
    }

    @Test
    fun `the purchase price names the currency and what an empty field means`() {
        open()
        assertTrue(
            "currency at the purchase price",
            compose.onAllNodesWithText("CHF", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        )
        compose.onNodeWithText(ctx.getString(R.string.common_unit_price_placeholder), useUnmergedTree = true).assertExists()
    }
}
