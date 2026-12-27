package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.screens.GalleryRoute
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uistate.loading
import coil3.ImageLoader
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A filter without sets survives a restart (the device remembers it); the gallery then says so and leads back to all
 * sets, instead of looking like an empty collection with search and filter hidden.
 *
 * Counter-checks (seen red):
 *   A  GalleryScreen counts only search and theme as filters → red in every test (first steps instead of “no hits”)
 *   B  FilterCount.storage counts only locations in the loaded list → red “an emptied storage location …”
 *   C  the header hidden on every error → red “another account's sets that cannot be loaded …”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp")
class GalleryFilterWayOutTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = CollectionWorld(ContextTexts(ctx))

    @After
    fun tearDown() = world.close()

    /** An app start with what the device remembers, up to the loaded gallery. */
    private fun start() {
        runBlocking { world.t.viewport.loadFilter() }
        val vm = world.gallery().also { it.loadSets() }
        val entry = world.entry()
        compose.setContent {
            BrickInventoryManagerTheme {
                GalleryRoute(vm, entry, ImageLoader.Builder(ctx).build(), onScanBarcode = {}, onSetClick = {})
            }
        }
        world.settle("gallery", { !vm.galleryState.value.fetch.loading }) { vm.galleryState.value }
        compose.waitForIdle()
        compose.onAllNodesWithText(ctx.getString(R.string.gallery_no_sets)).assertCountEquals(0)
    }

    private fun allSetsAreBack() {
        compose.waitForIdle()
        compose.onNodeWithText("Titanic", substring = true).assertExists()
        val kept = world.t.filterStore.run { storage["gallery"].orEmpty() to (accounts["gallery"] ?: ScopeFilter.ALL) }
        assertEquals("not kept for the next start", "" to ScopeFilter.ALL, kept)
    }

    @Test
    fun `an emptied storage location is named and taken back`() {
        world.t.filterStore.storage["gallery"] = "Garage"
        start()
        compose.onNodeWithText(ctx.getString(R.string.common_no_results)).assertExists()
        compose.onNodeWithContentDescription(ctx.getString(R.string.filter_remove, "Garage")).performClick()
        allSetsAreBack()
    }

    @Test
    fun `an account without sets leads back to all`() {
        world.t.filterStore.accounts["gallery"] = "2"
        val all = world.paths.responses["/api/v2/sets"]!!
        world.paths.responses["/api/v2/sets"] = """{"success":true,"total":0,"sets":[]}"""
        start()
        world.paths.responses["/api/v2/sets"] = all
        compose.onNodeWithText(ctx.getString(R.string.search_clear_all)).performClick()
        allSetsAreBack()
    }

    @Test
    fun `another account's sets that cannot be loaded do not hide the filter`() {
        world.t.filterStore.accounts["gallery"] = "2"
        world.paths.codes["/api/v2/sets"] = 500
        start()
        world.paths.codes.remove("/api/v2/sets")
        compose.onNodeWithContentDescription(ctx.getString(R.string.filter_button)).performClick()
        compose.waitForIdle()
        compose.onNodeWithText(ctx.getString(R.string.filter_reset)).performClick()
        allSetsAreBack()
    }
}
