package ch.brickinventoryapp.account

import android.content.Context
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.ui.screens.LocationsRoute
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The storage-locations page says what lies in each place, as the web does: an empty place reads
 * „nicht belegt“, a used one its counts with minifigures on their own; offline it says nothing.
 *
 * Counter-checks (measured 02.12.2026, each red on its own):
 *   the occupancy fetched with the household scope (`accounts` left out) → red "each place says …"
 *     ("own scope only")
 *   a place missing from the answer shown without text instead of „nicht belegt“ → red there
 *   the minifigures left out of the mapping (`minifigs` not carried) → red there („1 Minifigur“ missing)
 *   an unknown occupancy shown as „nicht belegt“ → red "without an answer no place claims to be empty"
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class StorageOccupancyTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = AccountWorld(ContextTexts(ctx))

    @After
    fun tearDown() = world.close()

    private fun show() {
        world.paths.responses["/api/v2/storage/locations"] = """{"success":true,"locations":[
            {"id":3,"name":"Keller"},{"id":4,"name":"Estrich"}]}"""
        val vm = world.settings()
        compose.setContent {
            BrickInventoryManagerTheme { LocationsRoute(vm, remember { SnackbarHostState() }, onBack = {}) }
        }
        world.settle("locations", { vm.storageState.value.own.size == 2 }, { vm.storageState.value })
        compose.waitForIdle()
    }

    @Test
    fun `each place says what lies there or that it is not in use`() {
        world.paths.responses["/api/v2/storage"] = """{"success":true,"locations":[
            {"location":"Keller","sets":3,"parts":2,"minifigs":1}]}"""
        show()
        val keller = listOf(
            ctx.resources.getQuantityString(R.plurals.storage_used_sets, 3, 3),
            ctx.resources.getQuantityString(R.plurals.storage_used_parts, 2, 2),
            ctx.resources.getQuantityString(R.plurals.storage_used_minifigs, 1, 1),
        ).joinToString(", ")
        compose.onNodeWithText(keller).fetchSemanticsNode("Keller: $keller")
        compose.onNodeWithText(ctx.getString(R.string.storage_unused)).fetchSemanticsNode("Estrich: nicht belegt")
        assertTrue("own scope only", world.paths.requestsTo("GET /api/v2/storage?accounts=own").isNotEmpty())
    }

    @Test
    fun `without an answer no place claims to be empty`() {
        world.paths.codes["/api/v2/storage"] = 503
        show()
        compose.onAllNodesWithText(ctx.getString(R.string.storage_unused)).assertCountEquals(0)
    }
}
