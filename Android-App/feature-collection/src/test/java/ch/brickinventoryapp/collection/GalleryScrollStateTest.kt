package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performScrollToIndex
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.BarcodeUiState
import ch.brickinventoryapp.collection.ui.GalleryUiState
import ch.brickinventoryapp.collection.ui.screens.GalleryEvents
import ch.brickinventoryapp.collection.ui.screens.GalleryScreen
import ch.brickinventoryapp.collection.ui.screens.GalleryState
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import coil3.ImageLoader
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The gallery scrolls the grid state it is given: the graph keeps that state across the trip to
 * the set detail, so a grid with a state of its own would start at the top again on return.
 *
 * Counter-check (patch gallery-own-scroll-state): GalleryRaster with
 * `state = rememberLazyGridState()` → red “the gallery scrolls the state it is given”.
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w411dp-h891dp-port-xxhdpi")
class GalleryScrollStateTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    @Test
    fun `the gallery scrolls the state it is given`() {
        val sets = (0 until 60).map { SetView(setNumber = "${1000 + it}-1", name = "Set $it") }
        val condition = GalleryState(
            AppUiState(isLoggedIn = true),
            ScopeUiState(),
            GalleryUiState(sets = sets, galleryTotal = sets.size),
            emptyMap(),
            BarcodeUiState(),
            StorageUiState()
        )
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
        val outside = LazyGridState()
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                Surface(color = MaterialTheme.colorScheme.background) {
                    GalleryScreen(
                        condition,
                        events,
                        ImageLoader.Builder(ctx).build(),
                        onScanBarcode = {},
                        onSetClick = {},
                        gridState = outside
                    )
                }
            }
        }
        compose.onNode(hasScrollToIndexAction() and SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange))
            .performScrollToIndex(40)
        compose.waitForIdle()
        assertTrue(
            "the grid scrolled a state of its own (outside at ${outside.firstVisibleItemIndex})",
            outside.firstVisibleItemIndex > 20
        )
    }
}
