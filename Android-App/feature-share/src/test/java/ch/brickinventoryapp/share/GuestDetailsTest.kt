package ch.brickinventoryapp.share

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.screens.GuestComponentScreen
import ch.brickinventoryapp.share.ui.screens.GuestWantedScreen
import ch.brickinventoryapp.share.ui.viewmodel.SharedComponentViewModel
import ch.brickinventoryapp.share.ui.viewmodel.SharedWantedViewModel
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.lang.reflect.Proxy

/**
 * The detail pages of a share's parts, minifigures and wishlist through their real ViewModels: the owner's header
 * and „used in“ list, a set there opening the set detail, the wishlist's facts and links, and none of the
 * owner's storage field, take-over, price alert or delete.
 *
 * Counter-checks (15.12.2026, each alone, then reverted):
 *   A  SharedComponentViewModel asking part() for a figure (colorId null as 0) → red „a minifigure asks …“
 *   B  GuestComponentScreen's TableRow with onClick = {} → red „a part's detail …“ (nothing opened)
 *   C  GuestWantedScreen without WantedLinks → red „the wishlist detail …“ (no BrickLink button)
 *   D  GuestComponentScreen showing the spinner instead of AreaFailure → red „a part the share no longer …“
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
        val args = buildMap<String, Any> {
            put("id", "s1")
            put("number", number)
            colorId?.let { put("colorId", it) }
        }
        val vm = SharedComponentViewModel(server, SavedStateHandle(args))
        val env = guest.env()
        compose.setContent {
            BrickInventoryManagerTheme {
                val usage by vm.usage.collectAsStateWithLifecycle()
                GuestComponentScreen(usage, vm.number, env, { opened += it }, vm::retry, {})
            }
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
    fun `a part the share no longer shows says so and offers to try again`() {
        server.usage = ShareResult.Failed("nicht gefunden")
        component("3001", 5)
        compose.onNodeWithText("nicht gefunden", substring = true).assertExists()
        compose.onNodeWithText(guest.text(R.string.common_retry)).assertExists()
    }

    @Test
    fun `the wishlist detail shows the facts, prices and links, without take-over or alert`() {
        val vm = SharedWantedViewModel(server, SavedStateHandle(mapOf("id" to "s1", "setNumber" to "75313-1", "condition" to "N")))
        val env = guest.env()
        val addresses = Proxy.newProxyInstance(AddressRules::class.java.classLoader, arrayOf(AddressRules::class.java)) { _, m, _ ->
            if (m.returnType == Boolean::class.javaPrimitiveType) false else null
        } as AddressRules
        compose.setContent {
            BrickInventoryManagerTheme {
                val detail by vm.detail.collectAsStateWithLifecycle()
                GuestWantedScreen(detail, vm.setNumber, vm.condition, env, addresses, vm::retry) {}
            }
        }
        compose.waitForIdle()
        compose.onNodeWithTag("guest-wanted-detail").performScrollToNode(hasText("Star Wars"))
        compose.onNodeWithTag("guest-wanted-detail").performScrollToNode(hasText(guest.text(R.string.catalog_buy_bricklink)))
        for (write in listOf(R.string.wanted_take, R.string.wanted_remove, R.string.detail_alert)) {
            compose.onNode(hasText(guest.text(write)) or hasContentDescription(guest.text(write))).assertDoesNotExist()
        }
    }
}
