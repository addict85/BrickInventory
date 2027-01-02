package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.BarcodeUiState
import ch.brickinventoryapp.collection.ui.GalleryUiState
import ch.brickinventoryapp.collection.ui.screens.GalleryEvents
import ch.brickinventoryapp.collection.ui.screens.GalleryScreen
import ch.brickinventoryapp.collection.ui.screens.GalleryState
import ch.brickinventoryapp.collection.ui.screens.WantedRoute
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uistate.Returned
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * An unsuccessful scan leads to manual adding: the gallery opens its add dialog and
 * acknowledges the request. What was read or typed before stands in the form with the reason; the watchlist's
 * form does the same. The build list's counterpart is checked in SubpagesTest.
 *
 * Counter-checks:
 *   (a) `form.openWith(returned)` removed from rememberFormOpening → red “after an unsuccessful scan the gallery opens …”
 *   (b) `onTaken()` removed there → red, the same test
 *   (c) AddDialog without the ErrorMessage of [problem] → red “a refused entry stands in the form …”
 *   (d) WantedItemAddDialog not starting with `start` → red “a failed scan for the watchlist …”
 *   (e) GalleryScreen without `searchFocus.requestFocus()` → red “typing in goes on in the search field …”
 */
@RunWith(RobolectricTestRunner::class)
class ManualEntryAfterScanTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    private var acknowledged = 0
    private var focused = 0
    private val recorded = mutableListOf<EntryRequest>()
    private val images = coil3.ImageLoader.Builder(ctx).build()

    private fun showGallery(barcode: BarcodeUiState) {
        val events = GalleryEvents(
            search = {},
            theme = {},
            sorting = {},
            account = {},
            storageLocation = {},
            refresh = {},
            setRecord = { recorded += it },
            manualEntryAcknowledged = { acknowledged++ },
            searchFocused = { focused++ },
        )
        val sets = listOf(SetView(setNumber = "75192-1", name = "Falcon"))
        val state = GalleryState(AppUiState(), ScopeUiState(), GalleryUiState(sets = sets), emptyMap(), barcode, StorageUiState())
        compose.setContent {
            BrickInventoryManagerTheme { GalleryScreen(state, events, images, onScanBarcode = {}, onSetClick = {}) }
        }
        compose.waitForIdle()
    }

    private fun button(label: Int) = compose.onNode(hasText(ctx.getString(label)) and hasClickAction())

    @Test
    fun `after an unsuccessful scan the gallery opens its add dialog and acknowledges`() {
        showGallery(BarcodeUiState(requestManualEntry = true))
        compose.onNodeWithText(ctx.getString(R.string.gallery_add_set_title)).assertExists()
        assertEquals("the request stays pending and would open the dialog again", 1, acknowledged)
    }

    @Test
    fun `a refused entry stands in the form again, with the reason above it`() {
        val typed = EntryRequest("75192-1", 3, 99.5.asMoney(), Condition.USED, storageLocation = "Regal A", currency = CurrencyCode.EUR)
        showGallery(BarcodeUiState(requestManualEntry = true, returned = Returned(typed, "Kein Platz")))
        compose.onNodeWithText("Kein Platz", useUnmergedTree = true).assertExists()
        button(R.string.gallery_add).performClick()
        compose.waitForIdle()
        val sent = recorded.single()
        assertEquals(typed, sent)
    }

    @Test
    fun `typing in goes on in the search field the scan was started from`() {
        showGallery(BarcodeUiState(focusSearch = true))
        compose.onNodeWithText(ctx.getString(R.string.gallery_add_set_title)).assertDoesNotExist()
        compose.onNodeWithContentDescription(ctx.getString(R.string.gallery_search_placeholder)).assertIsFocused()
        assertEquals(1, focused)
    }

    @Test
    fun `a failed scan for the watchlist opens its form with the number and the reason`() {
        val world = CollectionWorld(ContextTexts(ctx))
        try {
            val vm = world.wantedList()
            var taken = 0
            compose.setContent {
                BrickInventoryManagerTheme {
                    WantedRoute(
                        vm = vm,
                        imageLoader = images,
                        onScan = {},
                        onOpenSingle = { _, _ -> },
                        addresses = NetworkAddressRules,
                        scanned = Returned(EntryRequest("10294-1"), "Nicht gefunden").takeIf { taken == 0 },
                        onScannedTaken = { taken++ },
                    )
                }
            }
            compose.waitForIdle()
            compose.onNode(hasSetTextAction() and hasText("10294-1")).assertExists()
            compose.onNodeWithText("Nicht gefunden", useUnmergedTree = true).assertExists()
            assertEquals(1, taken)
        } finally {
            world.close()
        }
    }
}
