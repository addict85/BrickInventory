package ch.brickinventoryapp.parts

import android.content.Context
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.runtime.Composable
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performScrollToIndex
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.parts.ui.MinifigsUiState
import ch.brickinventoryapp.parts.ui.PartsSessionUiState
import ch.brickinventoryapp.parts.ui.PartsUiState
import ch.brickinventoryapp.parts.ui.screens.FiguresState
import ch.brickinventoryapp.parts.ui.screens.MinifigsScreen
import ch.brickinventoryapp.parts.ui.screens.PartsScreen
import ch.brickinventoryapp.parts.ui.screens.PartsState
import ch.brickinventoryapp.state.testing.noActions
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
 * Parts and figures scroll the grid state they are given: the graph keeps it across the detail
 * page, so a grid with a state of its own would start at the top again on return.
 *
 * Counter-checks (measured red as patches, :feature-parts:testDebugUnitTest):
 *   parts-own-scroll-state     PartsGrid with `state = rememberLazyGridState()` → red “parts scroll …”
 *   minifigs-own-scroll-state  MinifigsGrid likewise → red “figures scroll …”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w411dp-h891dp-port-xxhdpi")
class GridScrollStateTest {

    @get:Rule
    val compose = createComposeRule()

    private val images = ImageLoader.Builder(ApplicationProvider.getApplicationContext<Context>()).build()

    private fun scrolled(content: @Composable (LazyGridState) -> Unit): Int {
        val outside = LazyGridState()
        compose.setContent { BrickInventoryManagerTheme { content(outside) } }
        compose.onNode(hasScrollToIndexAction() and SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange))
            .performScrollToIndex(40)
        compose.waitForIdle()
        return outside.firstVisibleItemIndex
    }

    @Test
    fun `parts scroll the state they are given`() {
        val parts = (0 until 60).map { PartView(partNumber = "${3000 + it}", partName = "Part $it", colorId = 5) }
        val uiState = PartsState(
            PartsSessionUiState(),
            ScopeUiState(),
            PartsUiState(parts = parts, manualParts = emptyList(), partsTotal = parts.size),
            StorageUiState()
        )
        val index = scrolled { PartsScreen(uiState, noActions(), images, gridState = it) }
        assertTrue("the grid scrolled a state of its own (outside at $index)", index > 20)
    }

    @Test
    fun `figures scroll the state they are given`() {
        val figures = (0 until 60).map { FigureView(figNumber = "sw${1000 + it}", figName = "Figure $it") }
        val uiState = FiguresState(
            PartsSessionUiState(),
            ScopeUiState(),
            MinifigsUiState(minifigs = figures, manualFigs = emptyList()),
            StorageUiState()
        )
        val index = scrolled { MinifigsScreen(uiState, noActions(), images, gridState = it) }
        assertTrue("the grid scrolled a state of its own (outside at $index)", index > 20)
    }
}
