package ch.brickinventoryapp.parts

import android.content.Context
import androidx.compose.runtime.Composer
import androidx.compose.runtime.CompositionTracer
import androidx.compose.runtime.InternalComposeTracingApi
import androidx.compose.runtime.mutableStateOf
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.parts.ui.PartsSessionUiState
import ch.brickinventoryapp.parts.ui.PartsUiState
import ch.brickinventoryapp.parts.ui.screens.PartsScreen
import ch.brickinventoryapp.parts.ui.screens.PartsState
import ch.brickinventoryapp.parts.ui.viewmodel.PartsActions
import ch.brickinventoryapp.state.testing.noActions
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import coil3.ImageLoader
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.concurrent.atomic.AtomicInteger

/**
 * One part of the list changes: only its tile recomposes, the other visible tiles are skipped. The Compose
 * runtime's tracer sees every composable body that runs, so the count is that of PartCard bodies executed.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  PartsScreen building PartTiles anew per recomposition (no remember) → red "one changed part recomposes its
 *      tile alone" (every visible tile runs again: its click lambda captured a new PartTiles)
 *
 * Counter-checks (planned, verify in test phase):
 *   B  PartView removed from compose-stability.conf (model.domain.**) → red the same test (unstable parameter)
 *   C  the grid's item key from the index instead of part number and color → red the same test (tiles shift)
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w411dp-h891dp-port-xxhdpi")
@OptIn(InternalComposeTracingApi::class)
class PartTileRecompositionTest {

    @get:Rule
    val compose = createComposeRule()

    private val images = ImageLoader.Builder(ApplicationProvider.getApplicationContext<Context>()).build()
    private val tiles = AtomicInteger()

    // One instance for the whole test, as the ViewModel is: a new one per recomposition would be a new input.
    private val actions: PartsActions = noActions()

    @After
    fun tearDown() = Composer.setTracer(null)

    private fun state(parts: List<PartView>) =
        PartsState(PartsSessionUiState(), ScopeUiState(), PartsUiState(parts = parts, manualParts = emptyList()), StorageUiState())

    @Test
    fun `one changed part recomposes its tile alone`() {
        val parts = (0 until 40).map { PartView(partNumber = "${3000 + it}", partName = "Part $it", colorId = 5, totalQuantity = 1) }
        val shown = mutableStateOf(state(parts))
        Composer.setTracer(object : CompositionTracer {
            override fun isTraceInProgress(): Boolean = true
            override fun traceEventStart(key: Int, dirty1: Int, dirty2: Int, info: String) {
                if (info.startsWith("$TILE ")) tiles.incrementAndGet()
            }
            override fun traceEventEnd() = Unit
        })
        compose.setContent { BrickInventoryManagerTheme { PartsScreen(shown.value, actions, images) } }
        compose.waitForIdle()
        assertTrue("the first frame draws several tiles: ${tiles.get()}", tiles.get() > 2)

        tiles.set(0)
        shown.value = state(parts.toMutableList().also { it[1] = it[1].copy(totalQuantity = 7) })
        compose.waitForIdle()
        assertEquals(1, tiles.get())
    }

    private companion object {
        /** The tile's name as the compiler's trace marker gives it, followed by its source position. */
        const val TILE = "ch.brickinventoryapp.uiinventory.parts.PartCard"
    }
}
