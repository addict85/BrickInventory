package ch.brickinventoryapp.share

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.screens.GuestSetItem
import ch.brickinventoryapp.share.ui.screens.GuestWantedRoute
import ch.brickinventoryapp.share.ui.viewmodel.ComponentLoads
import ch.brickinventoryapp.share.ui.viewmodel.SharedWantedViewModel
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The details of a share's parts, minifigures and wishlist through their real loads: the owner's sheet with header
 * and „used in“ list, a set there opening the set detail, the wishlist's facts and links, and none of the
 * owner's storage field, take-over, price alert or delete.
 *
 * Counter-checks (15.12.2026, each alone, then reverted):
 *   A  ComponentLoads asking part() for a figure (colorId null as 0) → red „a minifigure asks …“
 *   B  SetItemDetail's UsedInSets with onOpenSet = {} → red „a part's detail …“ (nothing opened)
 *   C  GuestWantedScreen without WantedLinks → red „the wishlist detail …“ (no BrickLink button)
 *   D  GuestSetItem passing Load.Loads for a failed answer → red „a part the share no longer …“ (a spinner)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class GuestDetailsTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val guest = GuestHarness(compose, { compose.activity })
    private val server = guest.server
    private val opened = mutableListOf<String>()

    private fun component(number: String, colorId: Int?) {
        val loads = ComponentLoads(CoroutineScope(Dispatchers.Main), server, "s1", number, colorId)
        val env = guest.env()
        compose.setContent {
            BrickInventoryManagerTheme { GuestSetItem(loads, env, asDialog = false, onClose = {}, onOpenSet = { opened += it }) }
        }
        compose.waitForIdle()
    }

    @Test
    fun `a part's detail shows the owner's header and the sets holding it, a set opens its detail`() {
        component("3001", 5)
        assertEquals(listOf("part 3001 5"), server.calls.filter { !it.startsWith("image") })
        compose.onNodeWithText(guest.text(R.string.setitem_used_in)).assertExists()
        compose.onNodeWithText("75001-1", substring = true).performClick()
        assertEquals(listOf("75001-1"), opened)
        compose.onNode(hasText(guest.text(R.string.detail_storage))).assertDoesNotExist()
    }

    @Test
    fun `a minifigure asks its own route`() {
        component("sw0001a", null)
        assertEquals(listOf("minifig sw0001a"), server.calls.filter { !it.startsWith("image") })
    }

    @Test
    fun `a part the share no longer shows says so`() {
        server.usage = ShareResult.Failure(Outcome.Failure.Server(404, "nicht gefunden"))
        component("3001", 5)
        compose.onNodeWithText("nicht gefunden", substring = true).assertExists()
    }

    @Test
    fun `the wishlist detail shows the facts, prices and links, without take-over or alert`() {
        val vm = SharedWantedViewModel(server, SavedStateHandle(mapOf("id" to "s1", "setNumber" to "75313-1", "condition" to "N")))
        val env = guest.env()
        compose.setContent { BrickInventoryManagerTheme { GuestWantedRoute(vm.loads, vm.condition, env, testAddresses) {} } }
        compose.waitForIdle()
        compose.onNodeWithTag("guest-wanted-detail").performScrollToNode(hasText("Star Wars"))
        compose.onNodeWithTag("guest-wanted-detail").performScrollToNode(hasText(guest.text(R.string.catalog_buy_bricklink)))
        for (write in listOf(R.string.wanted_take, R.string.wanted_remove, R.string.detail_alert)) {
            compose.onNode(hasText(guest.text(write)) or hasContentDescription(guest.text(write))).assertDoesNotExist()
        }
    }
}
