package ch.brickinventoryapp.collection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.screens.GalleryRoute
import ch.brickinventoryapp.collection.ui.screens.WantedRoute
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.ui.testing.driveUntil
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A collection of [SETS] sets and a wishlist of as many: the whole list arrives in one response and lives
 * in the store, so what has to stay cheap is the way from the response to the screen state and the grid's
 * first frame. Measured on Robolectric (JVM), not a device; the budgets are generous so CI noise does not
 * trip them, an O(n²) step does. The times go to the test's standard output.
 *
 * Counter-checks (each alone, seen red):
 *   withWaiting() in GalleryViewModel compares every set with every other (O(n²)) → red “5000 sets reach …”
 *     at “mark and undo … took 1021 ms” (the list itself stayed under its budget: 2834 ms)
 *   GalleryRaster with all tiles in one grid item (a Column over the sets) instead of itemsIndexed
 *     → red “the grid composes only what is visible …” (OutOfMemoryError while composing 5000 tiles)
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class LargeCollectionTest {

    @get:Rule
    val compose = createComposeRule()

    private val world = CollectionWorld(ContextTexts(ApplicationProvider.getApplicationContext()))
    private val images = SampleImages.loader(ApplicationProvider.getApplicationContext())

    @After
    fun tearDown() = world.close()

    private fun numbered(i: Int) = "%05d-1".format(i)

    private fun bigCollection() {
        world.paths.responses["/api/v2/sets"] = buildString {
            append("""{"success":true,"total":$SETS,"sets":[""")
            for (i in 1..SETS) {
                if (i > 1) append(',')
                append("""{"set_number":"${numbered(i)}","name":"Set ${numbered(i)}","year":${2000 + i % 25},""")
                append(""""theme":"Theme ${i % 40}","quantity":${1 + i % 3},"num_parts":${100 + i}}""")
            }
            append("]}")
        }
        world.paths.responses["/api/v2/finance/pnl"] = buildString {
            append("""{"success":true,"currency":"CHF","totals":{"purchase":"0.00","current":"0.00"},"sets":[""")
            for (i in 1..SETS) {
                if (i > 1) append(',')
                append("""{"set_number":"${numbered(i)}","quantity":1,"current_price":${10 + i},"tile_price":${10 + i},"tile_pnl_pct":1.5,"tile_source":"market"}""")
            }
            append("]}")
        }
        world.paths.responses["/api/v2/wanted"] = buildString {
            append("""{"success":true,"item":[""")
            for (i in 1..SETS) {
                if (i > 1) append(',')
                append("""{"set_number":"${numbered(i)}","name":"Wunsch ${numbered(i)}","year":2020,"condition":"N","user_id":1,""")
                append(""""created_at":"2026-08-21T09:00:00Z","market_price":${20 + i},"currency":"CHF"}""")
            }
            append("]}")
        }
    }

    private fun millis(block: () -> Unit): Long {
        val start = System.nanoTime()
        block()
        return (System.nanoTime() - start) / 1_000_000
    }

    @Test
    fun `5000 sets reach the gallery state and the wishlist within budget`() {
        bigCollection()
        val gallery = world.gallery()
        val galleryMs = millis {
            gallery.loadSets()
            driveUntil("gallery", { world.paths.requests.size }) { gallery.galleryState.value.sets.size == SETS }
        }
        val prices = gallery.prices.value.size
        val markMs = millis {
            gallery.markForDeletion(numbered(SETS / 2), "x")
            driveUntil("marked", { world.paths.requests.size }) { gallery.galleryState.value.sets.size == SETS - 1 }
            gallery.undo()
            driveUntil("undone", { world.paths.requests.size }) { gallery.galleryState.value.sets.size == SETS }
        }
        val wanted = world.wantedList()
        val wantedMs = millis {
            wanted.loadWanted()
            driveUntil("wanted", { world.paths.requests.size }) { wanted.wantedState.value.wantedItem.size == SETS }
        }
        println(
            "LargeCollectionTest: $SETS sets → gallery state $galleryMs ms (prices $prices), mark+undo $markMs ms, " +
                "wishlist $wantedMs ms"
        )
        assertTrue("$SETS sets reach the gallery state in $galleryMs ms", galleryMs < BUDGET_MS)
        assertTrue("mark and undo over $SETS sets took $markMs ms", markMs < MAPPING_BUDGET_MS)
        assertTrue("$SETS wishes reach the wishlist state in $wantedMs ms", wantedMs < BUDGET_MS)
    }

    @Test
    fun `the grid composes only what is visible, also with 5000 sets`() {
        bigCollection()
        val gallery = world.gallery()
        gallery.loadSets()
        driveUntil("gallery", { world.paths.requests.size }) { gallery.galleryState.value.sets.size == SETS }
        val wanted = world.wantedList()
        wanted.loadWanted()
        driveUntil("wanted", { world.paths.requests.size }) { wanted.wantedState.value.wantedItem.size == SETS }
        // One composition for both screens: the rule takes setContent only once.
        var screen by mutableStateOf("")
        compose.setContent {
            when (screen) {
                "gallery" -> GalleryRoute(vm = gallery, entryVm = world.entry(), imageLoader = images, onScanBarcode = {}, onSetClick = {})
                "wanted" -> WantedRoute(
                    vm = wanted,
                    imageLoader = images,
                    onScan = {},
                    onOpenSingle = { _, _ -> },
                    addresses = NetworkAddressRules
                )
            }
        }
        compose.waitForIdle()
        val firstFrameMs = millis {
            screen = "gallery"
            compose.waitForIdle()
        }
        val tiles = compose.onAllNodesWithText("Set ", substring = true, useUnmergedTree = true).fetchSemanticsNodes().size
        val wantedFrameMs = millis {
            screen = "wanted"
            compose.waitForIdle()
        }
        val rows = compose.onAllNodesWithText("Wunsch ", substring = true, useUnmergedTree = true).fetchSemanticsNodes().size
        // The first frame includes loading Compose's classes on the JVM; back again shows the warm cost.
        val againMs = millis {
            screen = "gallery"
            compose.waitForIdle()
        }
        println(
            "LargeCollectionTest: first frame gallery $firstFrameMs ms ($tiles tiles), wishlist $wantedFrameMs ms ($rows rows), " +
                "gallery again $againMs ms"
        )
        assertTrue("the gallery again took $againMs ms", againMs < BUDGET_MS)
        assertTrue("the grid composes only what is visible ($tiles tiles)", tiles in 1..VISIBLE_AT_MOST)
        assertTrue("the wishlist composes only what is visible ($rows rows)", rows in 1..VISIBLE_AT_MOST)
        assertTrue("first frame of the gallery took $firstFrameMs ms", firstFrameMs < BUDGET_MS)
        assertTrue("first frame of the wishlist took $wantedFrameMs ms", wantedFrameMs < BUDGET_MS)
    }

    private companion object {
        const val SETS = 5000

        /** Far above the measured times (see the test's output: 0.3–3.3 s on the JVM), for CI noise. */
        const val BUDGET_MS = 8_000L

        /** Marking a set re-maps the whole state without the server: measured 5–6 ms, O(n²) took a second. */
        const val MAPPING_BUDGET_MS = 500L

        /** A phone screen shows a dozen tiles; the lazy grid composes a few beyond. */
        const val VISIBLE_AT_MOST = 60
    }
}
