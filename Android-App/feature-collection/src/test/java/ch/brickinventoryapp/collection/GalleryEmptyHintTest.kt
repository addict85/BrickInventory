package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.BarcodeUiState
import ch.brickinventoryapp.collection.ui.GalleryUiState
import ch.brickinventoryapp.collection.ui.screens.GalleryEvents
import ch.brickinventoryapp.collection.ui.screens.GalleryScreen
import ch.brickinventoryapp.collection.ui.screens.GalleryState
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The empty collection is a call to add the first set, without guessing at a missing Rebrickable key: that is
 * named only when a lookup reports it (vm_catalog_key_missing, EntryViewModelTest).
 *
 * Counter-check (17.12.2026, to be seen red in the next run): GalleryEmpty with a text that mentions
 * Rebrickable again → red “the empty collection does not guess at the key”; without its hint → red
 * “the empty collection asks for the first set”.
 */
@RunWith(RobolectricTestRunner::class)
class GalleryEmptyHintTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    private fun showEmpty() {
        val events = GalleryEvents(
            search = {},
            theme = {},
            sorting = {},
            account = {},
            storageLocation = {},
            refresh = {},
            setRecord = {},
            manualEntryAcknowledged = {}
        )
        val state = GalleryState(AppUiState(), ScopeUiState(), GalleryUiState(), emptyMap(), BarcodeUiState(), StorageUiState())
        val images = coil3.ImageLoader.Builder(ctx).build()
        compose.setContent {
            BrickInventoryManagerTheme {
                GalleryScreen(state, events, images, onScanBarcode = {}, onSetClick = {})
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `the empty collection asks for the first set`() {
        showEmpty()
        compose.onNodeWithText(ctx.getString(R.string.gallery_empty_hint)).assertExists()
    }

    @Test
    fun `the empty collection does not guess at the key`() {
        showEmpty()
        compose.onAllNodes(hasText("Rebrickable", substring = true)).assertCountEquals(0)
    }
}
