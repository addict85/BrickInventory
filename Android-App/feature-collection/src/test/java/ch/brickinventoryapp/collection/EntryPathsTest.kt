package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.BarcodeUiState
import ch.brickinventoryapp.collection.ui.dialogs.BarcodeDialogState
import ch.brickinventoryapp.collection.ui.dialogs.BarcodeResultDialog
import ch.brickinventoryapp.collection.ui.screens.AddSetDialog
import ch.brickinventoryapp.collection.ui.screens.AdoptionDialog
import ch.brickinventoryapp.collection.ui.viewmodel.EntryActions
import ch.brickinventoryapp.model.domain.CatalogSetView
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.LocationEntryView
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Every adding path of the collection asks for the storage location and starts at the default
 * (the star from settings); the set paths also ask for the owner, and without a household
 * no owner goes along.
 *
 * Counter-check (run here): `mutableStateOf(default)` → `mutableStateOf("")` for the location in
 * AddSetDialog → red “adding a set starts at the default location and asks for the owner”.
 * Counter-check (run here): `StorageLocationEntry(…)` removed from AdoptionDialog → red
 * “taking over from the watchlist starts at the default location”.
 * Counter-check (run here): `OwnerPicker(…)` removed from BarcodeResultDialog → red
 * “the barcode dialog starts at the default location and asks for the owner”.
 * Counter-check (run here): `glance.householdMembers.size > 1` → `> 0` in BarcodeResultDialog →
 * red “without a household the barcode dialog sends no owner”.
 * Counter-check (run here): `purchaseCurrency()` returning null always → red “the add dialog sends
 * the purchase currency only …”.
 */
@RunWith(RobolectricTestRunner::class)
class EntryPathsTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val household = listOf(MemberView(id = 1, username = "ich", isSelf = true), MemberView(id = 7, username = "lea"))
    private val ownerRow get() = ctx.getString(R.string.household_for_account) + ": ich"

    private fun show(content: @Composable () -> Unit) {
        compose.setContent { BrickInventoryManagerTheme { content() } }
        compose.waitForIdle()
    }

    private fun assertShown(text: String, what: String) =
        assertTrue("$what: “$text” not shown", compose.onAllNodesWithText(text, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())

    private class Recorder : EntryActions {
        var request: EntryRequest? = null
        override fun confirmAddBarcode(request: EntryRequest) { this.request = request }
        override fun cancelBarcode() = Unit
        override fun cancelCheck() = Unit
    }

    private fun barcode(members: List<MemberView>): Recorder {
        val actions = Recorder()
        val state = BarcodeDialogState(
            AppUiState(),
            ScopeUiState(householdMembers = members),
            BarcodeUiState(result = "75192-1", setName = "Millennium Falcon"),
            StorageUiState(own = listOf(LocationEntryView(3, 1, "Regal A")), default = LocationEntryView(3, 1, "Regal A"))
        )
        show { BarcodeResultDialog(state, actions, coil3.ImageLoader.Builder(ctx).build(), addresses = NetworkAddressRules) }
        return actions
    }

    @Test
    fun `adding a set starts at the default location and asks for the owner`() {
        show {
            AddSetDialog(
                onDismiss = {},
                onAdd = {},
                householdMembers = household,
                storageLocations = listOf("Regal A"),
                default = "Regal A",
                immediatelyFocus = false
            )
        }
        assertShown("Regal A", "location")
        assertShown(ownerRow, "owner")
    }

    /** As on the web: a price paid in another currency goes along with it, the account's own does not. */
    @Test
    fun `the add dialog sends the purchase currency only for a price in another currency`() {
        var request: EntryRequest? = null
        show {
            AddSetDialog(onDismiss = {}, onAdd = { request = it }, currency = CurrencyCode.CHF, immediatelyFocus = false)
        }
        compose.onNodeWithText(ctx.getString(R.string.gallery_set_number)).performTextInput("75192")
        compose.onNodeWithText(ctx.getString(R.string.gallery_purchase_price)).performTextInput("650")
        compose.onNodeWithText(ctx.getString(R.string.gallery_add)).performClick()
        compose.waitForIdle()
        assertNull("the account's currency is not sent", request?.currency)
        assertEquals("75192", request?.setNumber)

        compose.onNodeWithContentDescription(ctx.getString(R.string.gallery_purchase_currency_value, "CHF")).performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText("EUR").onLast().performClick()
        compose.waitForIdle()
        compose.onNodeWithText(ctx.getString(R.string.gallery_add)).performClick()
        compose.waitForIdle()
        assertEquals(CurrencyCode.EUR, request?.currency)
        assertNull("no day picked: the server takes today", request?.purchaseDate)
    }

    /**
     * As on the web, a name finds the set. Counter-check (measured 01.12.2026): the tap on a
     * suggestion not putting its number into the field → red (“Falcon” went out, nothing was added).
     */
    @Test
    fun `the add dialog finds a set by name and adds its number`() {
        var request: EntryRequest? = null
        val asked = mutableListOf<String>()
        show {
            AddSetDialog(onDismiss = {}, onAdd = { request = it }, immediatelyFocus = false, suggest = { q ->
                asked += q
                listOf(CatalogSetView("75192-1", "Millennium Falcon", 2017))
            })
        }
        compose.onNodeWithText(ctx.getString(R.string.gallery_set_by_number_or_name)).performTextInput("Falcon")
        compose.mainClock.advanceTimeBy(500)
        compose.waitForIdle()
        assertEquals(listOf("Falcon"), asked)
        compose.onNodeWithText(ctx.getString(R.string.gallery_add)).performClick()
        compose.waitForIdle()
        assertNull("a bare name goes out as a set number", request)
        compose.onNodeWithText("75192-1 · Millennium Falcon · 2017").performClick()
        compose.waitForIdle()
        compose.onNodeWithText(ctx.getString(R.string.gallery_add)).performClick()
        compose.waitForIdle()
        assertEquals("75192-1", request?.setNumber)
    }

    @Test
    fun `taking over from the watchlist starts at the default location`() {
        show {
            AdoptionDialog(
                WantedItemView(setNumber = "10305-1", name = "Lion Knights' Castle"),
                storageLocations = listOf("Regal A"),
                locationDefault = "Regal A",
                onDismiss = {},
                onAdopt = { _, _, _, _ -> }
            )
        }
        assertShown("Regal A", "location")
    }

    @Test
    fun `the barcode dialog starts at the default location and asks for the owner`() {
        val actions = barcode(household)
        assertShown("Regal A", "location")
        assertShown(ownerRow, "owner")
        compose.onNodeWithText(ctx.getString(R.string.barcode_add)).performClick()
        compose.waitForIdle()
        assertEquals("owner", 1, actions.request?.owner)
        assertEquals("location", "Regal A", actions.request?.storageLocation)
    }

    @Test
    fun `without a household the barcode dialog sends no owner`() {
        val actions = barcode(listOf(MemberView(id = 1, username = "ich", isSelf = true)))
        compose.onNodeWithText(ctx.getString(R.string.barcode_add)).performClick()
        compose.waitForIdle()
        assertEquals("owner", null, actions.request?.owner)
    }
}
