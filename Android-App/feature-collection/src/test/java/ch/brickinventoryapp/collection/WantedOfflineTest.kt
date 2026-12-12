package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.screens.WantedRoute
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.testing.PhotoStudio
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.net.ConnectException

/**
 * The watchlist without network: the cached items stay, the offline hint names their time and
 * offers a retry, and pulling the list down asks the server again — as gallery and parts do.
 *
 * Counter-checks (seen red):
 *   OfflineHint in WantedListScreen given null instead of offlineStatus → red “the offline hint is missing”
 *   PullToRefreshBox replaced by the former Column → red “pulled: not ready …” (no new fetch)
 */
@RunWith(RobolectricTestRunner::class)
class WantedOfflineTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = CollectionWorld(ContextTexts(ctx))

    @After
    fun tearDown() = world.close()

    private fun wantedFetches() = world.paths.requests.count { it.startsWith("GET /api/v2/wanted") }

    @Test
    fun `without network the cached watchlist shows with the offline hint and can be pulled`() {
        val vm = world.wantedList().also { it.loadWanted() }
        PhotoStudio(compose, world::settle).show(
            "wanted-offline",
            ready = { vm.wantedState.value.wantedItem.isNotEmpty() },
            condition = { vm.wantedState.value }
        ) {
            WantedRoute(
                vm = vm,
                imageLoader = coil3.ImageLoader.Builder(ctx).build(),
                onScan = {},
                onOpenSingle = { _, _ -> },
                addresses = NetworkAddressRules
            )
        }
        world.paths.priority = { method, path ->
            if (method == "GET" && path.startsWith("/api/v2/wanted")) throw ConnectException("kein Netz") else null
        }
        vm.loadWanted()
        world.settle("offline", { vm.wantedState.value.offlineStatus != null }, { vm.wantedState.value })
        compose.waitForIdle()

        assertTrue("the cached items stay", vm.wantedState.value.wantedItem.isNotEmpty())
        val hint = ctx.getString(R.string.offline_state, "").trim()
        assertTrue(
            "the offline hint is missing",
            compose.onAllNodes(hasText(hint, substring = true), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        )

        val before = wantedFetches()
        compose.onNodeWithText(vm.wantedState.value.wantedItem.first().name!!, substring = true, useUnmergedTree = true)
            .performTouchInput { swipeDown(startY = top, endY = top + 1500f, durationMillis = 400) }
        world.settle("pulled", { wantedFetches() > before }, { world.paths.requests })
        assertTrue("pulling the list asks the server again", wantedFetches() > before)
    }
}
