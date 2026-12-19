package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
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
 * The empty collection is a call to add the first set, with the first steps as in the web app: a standard
 * account reads nothing about the Rebrickable key (only an administrator can enter it), the app step is done.
 *
 * Counter-check (18.12.2026): GalleryFirstSteps without the `admin` condition → red “the empty collection does
 * not guess at the key”; the pair step open → red “an administrator sees the key step, the app step is done”.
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

    private fun showEmpty(admin: Boolean = false) {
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
        val state = GalleryState(
            AppUiState(isAdmin = admin),
            ScopeUiState(),
            GalleryUiState(),
            emptyMap(),
            BarcodeUiState(),
            StorageUiState(),
        )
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

    @Test
    fun `an administrator sees the key step, the app step is done`() {
        showEmpty(admin = true)
        compose.onNodeWithText(ctx.getString(R.string.first_steps_title)).assertExists()
        compose.onNodeWithText(ctx.getString(R.string.first_steps_key), useUnmergedTree = true).assertExists()
        compose.onNode(
            hasText(ctx.getString(R.string.first_steps_pair)) and
                SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, ctx.getString(R.string.first_steps_done))
        ).assertExists()
    }
}
