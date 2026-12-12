package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.BarcodeUiState
import ch.brickinventoryapp.collection.ui.GalleryUiState
import ch.brickinventoryapp.collection.ui.screens.GalleryEvents
import ch.brickinventoryapp.collection.ui.screens.GalleryScreen
import ch.brickinventoryapp.collection.ui.screens.GalleryState
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The empty collection names the missing Rebrickable key; only an admin can enter it, so only
 * an admin is told to, everyone else learns who does.
 *
 * Counter-check (seen red 02.12.2026): GalleryEmpty always showing the admin text → red
 * “a normal user is not told to enter the key”; always the user text → red “an admin …”.
 */
@RunWith(RobolectricTestRunner::class)
class GalleryEmptyHintTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    private fun showEmpty(admin: Boolean) {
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
                GalleryScreen(state, events, images, onScanBarcode = {}, onSetClick = {}, admin = admin)
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `a normal user is not told to enter the key`() {
        showEmpty(admin = false)
        compose.onNodeWithText(ctx.getString(R.string.gallery_empty_hint)).assertExists()
    }

    @Test
    fun `an admin is told where to enter the key`() {
        showEmpty(admin = true)
        compose.onNodeWithText(ctx.getString(R.string.gallery_empty_hint_admin)).assertExists()
    }
}
