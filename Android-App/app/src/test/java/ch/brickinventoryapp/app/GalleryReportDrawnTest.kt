package ch.brickinventoryapp.app

import android.content.Context
import androidx.activity.FullyDrawnReporter
import androidx.activity.FullyDrawnReporterOwner
import androidx.activity.compose.LocalFullyDrawnReporterOwner
import androidx.compose.runtime.CompositionLocalProvider
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.app.testing.Examples
import ch.brickinventoryapp.collection.ui.screens.GalleryRoute
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.testing.driveUntil
import ch.brickinventoryapp.uistate.Load
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.concurrent.Executor

/**
 * The gallery reports itself fully drawn once its list is loaded, also when the collection is empty: the start
 * benchmark otherwise waited for tiles that never come. While the list is still loading it reports nothing.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  ReportDrawnWhen back to `gallery.sets.isNotEmpty()` → red “an empty collection reports drawn”
 *
 * Counter-checks (planned, verify in test phase):
 *   B  the gallery's initial state back to fetch = Data → red “nothing is reported while the list loads”
 */
@RunWith(RobolectricTestRunner::class)
class GalleryReportDrawnTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = Examples.World(ContextTexts(ctx))
    private var reported = false
    private val owner = object : FullyDrawnReporterOwner {
        override val fullyDrawnReporter = FullyDrawnReporter(Executor { it.run() }) { reported = true }
    }

    @After
    fun tearDown() = world.close()

    private fun show() {
        // The sample session names no server, so nothing triggers the first fetch: the page's pull does (as MainScreens).
        val vm = world.gallery().also { it.loadSets() }
        compose.setContent {
            CompositionLocalProvider(LocalFullyDrawnReporterOwner provides owner) {
                GalleryRoute(vm = vm, entryVm = world.entry(), imageLoader = SampleImages.loader(ctx), onScanBarcode = {}, onSetClick = {})
            }
        }
        driveUntil("gallery loaded", requests = { world.paths.requests.size }, condition = { vm.galleryState.value }) {
            vm.galleryState.value.fetch is Load.Data
        }
        compose.waitForIdle()
    }

    @Test
    fun `an empty collection reports drawn once its list is loaded`() {
        world.paths.responses["/api/v2/sets"] = """{"success":true,"total":0,"sets":[]}"""
        show()
        assertTrue("an empty collection reports drawn", reported)
    }

    @Test
    fun `nothing is reported while the list loads`() {
        world.paths.missing += "/api/v2/sets"
        val vm = world.gallery()
        compose.mainClock.autoAdvance = false
        compose.setContent {
            CompositionLocalProvider(LocalFullyDrawnReporterOwner provides owner) {
                GalleryRoute(vm = vm, entryVm = world.entry(), imageLoader = SampleImages.loader(ctx), onScanBarcode = {}, onSetClick = {})
            }
        }
        compose.mainClock.advanceTimeBy(300)
        assertFalse("nothing is reported while the list loads", reported)
    }
}
