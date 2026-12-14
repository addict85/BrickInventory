package ch.brickinventoryapp.collection

import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.screens.GalleryAndDetailRoute
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.state.testing.SampleWorld
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The collection on a wide window: back closes the set detail next to the gallery first and
 * only then leaves the gallery, like the watchlist and the parts (ListAndDetail).
 *
 * Counter-checks (run locally):
 *   onCloseDetail not passed on to ListAndDetail → red “the first back closes the detail”
 *   onCloseDetail passed on without `takeIf { open != null }` → red “without a detail back leaves the gallery”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w1000dp-h700dp-land")
class GalleryAndDetailBackTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val world = CollectionWorld(ContextTexts(ApplicationProvider.getApplicationContext()))

    @Test
    fun `back closes the set detail before it leaves the gallery`() {
        var left = 0
        var open by mutableStateOf<String?>(SampleWorld.SET)
        val gallery = world.gallery()
        val entry = world.entry()
        compose.setContent {
            BrickInventoryManagerTheme {
                // What lies below: the navigation that would leave the gallery.
                BackHandler { left++ }
                GalleryAndDetailRoute(
                    gallery,
                    entry,
                    SampleImages.loader(compose.activity),
                    open = open,
                    onSetClick = { open = it },
                    onScanBarcode = {},
                    onCloseDetail = { open = null }
                ) {
                    Text("Detail")
                }
            }
        }
        compose.waitForIdle()
        back()
        assertEquals("the first back closes the detail", null to 0, open to left)
        back()
        assertEquals("without a detail back leaves the gallery", 1, left)
    }

    private fun back() {
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
    }
}
