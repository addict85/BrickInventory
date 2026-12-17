package ch.brickinventoryapp.collection

import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.BarcodeUiState
import ch.brickinventoryapp.collection.ui.dialogs.BarcodeDialogState
import ch.brickinventoryapp.collection.ui.dialogs.BarcodeResultDialog
import ch.brickinventoryapp.collection.ui.screens.AddSetDialog
import ch.brickinventoryapp.collection.ui.screens.SetPreviewSource
import ch.brickinventoryapp.collection.ui.viewmodel.EntryActions
import ch.brickinventoryapp.model.domain.CatalogSetView
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.testing.ImageRequests
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uiinventory.gallery.SetCard
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A set the server has not stored yet loads its image through the server's proxy, never straight
 * from the CDN: the device talking to the CDN itself was what Cloudflare blocked.
 *
 * Counter-check (patch gallery-tile-straight-to-cdn): SetCard passes set.imageUrl
 * to the image unresolved → red “a gallery tile without a stored image asks the server's proxy”.
 * Counter-check (03.12.2026): BarcodeResultDialog back to `imageLocal ?: imageUrl` → red “the scan
 * dialog for a set not yet added asks the server's proxy” (the CDN address, which ImageHostGuard
 * refuses: the user saw only the placeholder).
 * Counter-check (04.12.2026): SetImagePreview() call removed from AddSetDialog → red “the add dialog
 * asks the server's proxy for a picked set not yet added” and “… the stored image for a typed set
 * already added” (no image requested). SetSuggestions without `items.firstOrNull { it.named(query) }`
 * → red only the typed case.
 */
@RunWith(RobolectricTestRunner::class)
class ImagesViaServerTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `a gallery tile without a stored image asks the server's proxy`() {
        val images = ImageRequests(ApplicationProvider.getApplicationContext())
        val set = SetView(setNumber = "75192-1", name = "Millennium Falcon", imageUrl = CDN)
        compose.setContent { BrickInventoryManagerTheme { SetCard(set, SERVER, images.loader, onClick = {}) } }
        compose.waitForIdle()
        assertTrue("no image requested", images.addresses.isNotEmpty())
        assertEquals(
            "straight to the CDN: ${images.addresses}",
            emptyList<String>(),
            images.addresses.filterNot { it.startsWith("$SERVER/api/v2/img-proxy?url=") }
        )
    }

    /** Phone-sized: on Robolectric's default screen the dialog lays out at zero size. */
    @Test
    @Config(qualifiers = "w411dp-h891dp-port-xxhdpi")
    fun `the scan dialog for a set not yet added asks the server's proxy`() {
        val images = ImageRequests(ApplicationProvider.getApplicationContext())
        val state = BarcodeDialogState(
            AppUiState(serverUrl = SERVER),
            ScopeUiState(),
            BarcodeUiState(result = "5010881-1", setName = "Inside Santa's Workshop", imageUrl = SANTA),
            StorageUiState()
        )
        val actions = object : EntryActions {
            override fun confirmAddBarcode(wish: EntryRequest) = Unit
            override fun cancelBarcode() = Unit
            override fun cancelCheck() = Unit
        }
        compose.setContent {
            BrickInventoryManagerTheme { BarcodeResultDialog(state, actions, images.loader, addresses = NetworkAddressRules) }
        }
        compose.waitForIdle()
        assertEquals(
            listOf("$SERVER/api/v2/img-proxy?url=https%3A%2F%2Fcdn.rebrickable.com%2Fmedia%2Fsets%2F5010881-1.jpg"),
            images.addresses
        )
    }

    /** "Add set" without a scan shows the same image once a set is picked; never one per keystroke. */
    @Test
    @Config(qualifiers = "w411dp-h891dp-port-xxhdpi")
    fun `the add dialog asks the server's proxy for a picked set not yet added`() {
        val images = addDialog(CatalogSetView("5010881-1", "Inside Santa's Workshop", 2019, imageUrl = SANTA))
        compose.onNodeWithText(label()).performTextInput("Santa")
        compose.mainClock.advanceTimeBy(500)
        compose.waitForIdle()
        assertEquals("before the pick", emptyList<String>(), images.addresses)
        compose.onNodeWithText("5010881-1 · Inside Santa's Workshop · 2019").performClick()
        compose.mainClock.advanceTimeBy(500)
        compose.waitForIdle()
        assertEquals(
            listOf("$SERVER/api/v2/img-proxy?url=https%3A%2F%2Fcdn.rebrickable.com%2Fmedia%2Fsets%2F5010881-1.jpg"),
            images.addresses.distinct()
        )
    }

    @Test
    @Config(qualifiers = "w411dp-h891dp-port-xxhdpi")
    fun `the add dialog loads the stored image for a typed set already added`() {
        val images = addDialog(
            CatalogSetView(
                "75192-1",
                "Millennium Falcon",
                2017,
                imageUrl = CDN,
                imageLocal = "/images/sets/75192-1_thumb.jpg",
                owned = true,
                ownedQuantity = 1
            )
        )
        compose.onNodeWithText(label()).performTextInput("75192")
        compose.mainClock.advanceTimeBy(500)
        compose.waitForIdle()
        assertEquals(listOf("$SERVER/images/sets/75192-1.jpg"), images.addresses.distinct())
    }

    private fun label() = ApplicationProvider.getApplicationContext<android.content.Context>()
        .getString(R.string.gallery_set_by_number_or_name)

    private fun addDialog(set: CatalogSetView): ImageRequests {
        val images = ImageRequests(ApplicationProvider.getApplicationContext())
        compose.setContent {
            BrickInventoryManagerTheme {
                AddSetDialog(
                    onDismiss = {},
                    onAdd = {},
                    immediatelyFocus = false,
                    suggest = { listOf(set) },
                    preview = SetPreviewSource(SERVER, images.loader)
                )
            }
        }
        compose.waitForIdle()
        return images
    }

    private companion object {
        const val SERVER = "http://nas:3000"
        const val CDN = "https://cdn.rebrickable.com/media/sets/75192-1.jpg"
        const val SANTA = "https://cdn.rebrickable.com/media/sets/5010881-1.jpg"
    }
}
