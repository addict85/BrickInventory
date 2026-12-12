package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.screens.WantedRoute
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.testing.PhotoStudio
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The watchlist's add field takes a name as on the web: the catalog suggests sets, a tap puts
 * the number in, and only the number goes to the server. A bare name is refused with the
 * add-set dialog's sentence.
 *
 * Counter-check (run here): `SetSuggestions(…)` removed from WantedItemAddDialog → red
 * “the catalog was not asked by name”.
 * Counter-check (run here): the `numberError(…)` check in its onConfirm back to `number.isBlank()`
 * → red: the “Bitte einen Vorschlag antippen …” hint not found, the name went out instead.
 */
@RunWith(RobolectricTestRunner::class)
class WantedAddByNameTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = CollectionWorld(ContextTexts(ctx))

    @After
    fun tearDown() = world.close()

    @Test
    fun `the watchlist finds a set by name and adds its number`() {
        world.paths.responses["/api/v2/catalog/sets"] = """{"success":true,"total":1,"page":1,"page_size":8,"pages":1,
            "sets":[{"set_number":"75192-1","name":"Millennium Falcon","year":2017,"image_local":"/beispiel/set1.png"}]}"""
        world.paths.priority = { method, path ->
            if (method == "POST" && path.startsWith("/api/v2/wanted")) 200 to """{"success":true,"was_new":true,"item":null}""" else null
        }
        val vm = world.wantedList().also { it.loadWanted() }
        PhotoStudio(compose, world::settle).show(
            "wanted-by-name",
            ready = { vm.wantedState.value.wantedItem.isNotEmpty() },
            condition = { vm.wantedState.value }
        ) {
            WantedRoute(vm = vm, imageLoader = coil3.ImageLoader.Builder(ctx).build(), onScan = {
                }, onOpenSingle = { _, _ -> }, addresses = NetworkAddressRules)
        }
        compose.onNodeWithContentDescription(ctx.getString(R.string.wanted_add_title)).performClick()
        compose.onNodeWithText(ctx.getString(R.string.gallery_set_by_number_or_name)).performTextInput("Falcon")
        compose.mainClock.advanceTimeBy(500)
        compose.waitForIdle()
        assertTrue(
            "the catalog was not asked by name",
            world.paths.requestsTo("GET /api/v2/catalog/sets?").any { "q=Falcon" in it }
        )

        compose.onNodeWithText(ctx.getString(R.string.wanted_add_submit)).performClick()
        compose.waitForIdle()
        compose.onNodeWithText(ctx.getString(R.string.record_number_pick), useUnmergedTree = true).assertExists()
        assertTrue("a bare name went out as a set number", world.paths.requestsTo("POST /api/v2/wanted").isEmpty())

        compose.onNodeWithText("75192-1 · Millennium Falcon · 2017").performClick()
        compose.onNodeWithText(ctx.getString(R.string.wanted_add_submit)).performClick()
        world.settle("added", { world.paths.requestsTo("POST /api/v2/wanted").isNotEmpty() }, { world.paths.requests })
        val sent = world.paths.bodyBytes[world.paths.requests.indexOfFirst { it.startsWith("POST /api/v2/wanted") }]
        assertEquals("75192-1", org.json.JSONObject(sent).getString("set_number"))
    }
}
