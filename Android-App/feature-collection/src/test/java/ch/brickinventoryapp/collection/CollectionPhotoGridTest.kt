package ch.brickinventoryapp.collection

import androidx.compose.runtime.Composable
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.screens.GalleryRoute
import ch.brickinventoryapp.collection.ui.screens.SetDetailRoute
import ch.brickinventoryapp.collection.ui.screens.WantedRoute
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.state.testing.SampleWorld
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.uistate.loading
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

/**
 * Gallery, set detail and wishlist with the sample data in three designs, light and dark, on
 * phone and tablet, in German (de-CH) like most users. CI compares against the references in
 * src/test/screenshots (verifyRoborazziDebug); the other variants are CollectionPhotoVariantsTest.
 *
 * Counter-check: a colour changed in Theme.kt → verifyRoborazziDebug red (measured on LoginPhotoGridTest).
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CollectionPhotoGridTest(private val design: String, private val dark: Boolean, private val device: String) {

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}-{1}-{2}")
        fun cases(): List<Array<Any>> = listOf("classic", "brick", "stud").flatMap { d ->
            listOf(false, true).flatMap { dk -> listOf("phone", "tablet").map { g -> arrayOf<Any>(d, dk, g) } }
        }
    }

    @get:Rule
    val compose = createComposeRule()

    private val world = CollectionWorld(ContextTexts(ApplicationProvider.getApplicationContext()))
    private val studio = PhotoStudio(compose, world::settle)
    private val images = SampleImages.loader(ApplicationProvider.getApplicationContext())
    private val before = Locale.getDefault()

    @After
    fun tearDown() {
        Locale.setDefault(before)
        world.close()
    }

    private fun photo(name: String, ready: () -> Boolean, condition: () -> Any?, content: @Composable () -> Unit) {
        studio.showInGrid(name, design, dark, device, ready, condition, content)
        studio.photo(name, design, dark, device)
    }

    @Test
    fun gallery() {
        val vm = world.gallery().also { it.loadSets() }
        photo(
            "gallery",
            { vm.galleryState.value.let { it.sets.isNotEmpty() && it.stats != null && !it.fetch.loading } },
            { vm.galleryState.value }
        ) {
            GalleryRoute(vm = vm, entryVm = world.entry(), imageLoader = images, onScanBarcode = {}, onSetClick = {})
        }
    }

    @Test
    fun setDetail() {
        val vm = world.setDetail()
        // All sections, not only the set: a photo in the middle of loading deviates from the reference.
        val done = {
            vm.setDetailState.value.let { s ->
                s.setDetail != null && s.setPrice != null && s.priceHistory != null && s.acquisitions.isNotEmpty() &&
                    !s.detailFetch.loading && !s.priceFetch.loading && !s.historyFetch.loading && !s.purchasesFetch.loading
            }
        }
        photo("set-detail", done, { vm.setDetailState.value }) {
            SetDetailRoute(setNumber = SampleWorld.SET, vm = vm, serverUrl = "", imageLoader = images, onBack = {
            }, onDelete = {}, addresses = NetworkAddressRules)
        }
    }

    @Test
    fun wantedList() {
        val vm = world.wantedList().also { it.loadWanted() }
        photo("wanted-list", { vm.wantedState.value.wantedItem.isNotEmpty() }, { vm.wantedState.value }) {
            WantedRoute(vm = vm, imageLoader = images, onScan = {}, onOpenSingle = { _, _ -> }, addresses = NetworkAddressRules)
        }
    }
}
