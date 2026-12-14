package ch.brickinventoryapp.share

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.dataapi.share.SharePage
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedSet
import ch.brickinventoryapp.dataapi.share.SharedValuedSet
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.screens.ShareScreen
import ch.brickinventoryapp.share.ui.viewmodel.ShareViewModel
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * One share as the guest sees it, through the real ViewModel against an in-memory server: only the shared views
 * get a tab, a view the owner took back disappears, an ended share offers removal, purchase cost only where the
 * share sends it, and a network failure offers „try again“.
 *
 * Counter-checks (each alone, then reverted):
 *   A  ShareLoader.open() with ORDER instead of the shared views → red „only the shared views get a tab“
 *   B  ShareLoader.fetch() without the ViewNotAllowed branch (a failure line instead) → red „a view the owner
 *      took back loses its tab“
 *   C  ShareLoader.fetch() treating Ended like any failure (content line) → red „an ended share shows the notice …“
 *   D  FinancesContent() showing costBasis as 0 when null → red „purchase cost only where the share sends it“
 *   E  ShareScreen's Content() without the Offline branch (generic error, no retry) → red „a network failure …“
 *   F  ShareRows back to the raw `it.condition` in the details → red „the condition reads as a word …“ (“N” shown)
 *   G  ShareLoader.more() asking page 1 again → red „a longer list loads its next page …“ (second set missing)
 *   H  the LaunchedEffect in the „more“ item removed → red „a longer list loads its next page …“ (page 2 never asked)
 *   J  PullToRefreshBox with onRefresh = {} → red „pulling the list down asks the share anew“
 *   K  (14.12.2026) content() always without onOpenSet → red „a set opens its detail …“ (no click action)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ShareScreenTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val server = FakeShares()
    private var removed = 0

    private fun text(id: Int, vararg args: Any) = compose.activity.getString(id, *args)

    private val opened = mutableListOf<String>()

    private fun show() {
        val vm = ShareViewModel(server, server, Dispatchers.Unconfined, SavedStateHandle(mapOf("id" to "s1")))
        compose.setContent {
            BrickInventoryManagerTheme {
                val state by vm.state.collectAsStateWithLifecycle()
                ShareScreen(state, vm, onRemove = { removed++ }, onBack = {}, onOpenSet = { opened += it })
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `a set opens its detail with the instructions, a row of the finances does not`() {
        server.finances = ShareResult.Ok(
            FakeShares.finances(costBasis = null).copy(
                sets = listOf(SharedValuedSet("75001-1", "Geteiltes Set", 1, "N", null, null, null, null, null)),
            ),
        )
        show()
        compose.onNodeWithTag("share-row-75001-1").assertHasClickAction().performClick()
        assertEquals(listOf("75001-1"), opened)
        compose.onNodeWithTag("share-tab-finances").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("share-row-75001-1").performScrollTo().assertHasNoClickAction()
    }

    @Test
    fun `only the shared views get a tab`() {
        show()
        compose.onNodeWithText(text(R.string.share_banner, "Anna")).assertExists()
        compose.onNodeWithTag("share-tab-sets").assertExists()
        compose.onNodeWithTag("share-tab-finances").assertExists()
        for (hidden in listOf("parts", "minifigs", "wanted")) compose.onNodeWithTag("share-tab-$hidden").assertDoesNotExist()
        compose.onNodeWithText("Geteiltes Set").assertExists()
    }

    @Test
    fun `the condition reads as a word in the guest's language, an unknown one not at all`() {
        server.sets = ShareResult.Ok(
            SharePage(
                listOf(
                    SharedSet("75001-1", "Neues Set", 2020, "Probe", 50, 1, "N", null),
                    SharedSet("75002-1", "Altes Set", 2021, "Probe", 50, 1, "U", null),
                    SharedSet("75003-1", "Fremdes Set", 2022, "Probe", 50, 1, "X", null),
                ),
                3,
            )
        )
        show()
        val list = compose.onNodeWithTag("share-list")
        list.performScrollToNode(hasText("75001-1 · 2020 · Probe · ${text(R.string.condition_new)}"))
        list.performScrollToNode(hasText("75002-1 · 2021 · Probe · ${text(R.string.condition_used)}"))
        list.performScrollToNode(hasText("75003-1 · 2022 · Probe"))
    }

    @Test
    fun `a view the owner took back loses its tab`() {
        server.sets = ShareResult.ViewNotAllowed
        show()
        compose.onNodeWithTag("share-tab-sets").assertDoesNotExist()
        compose.onNodeWithTag("share-finances").assertExists()
    }

    @Test
    fun `an ended share shows the notice and offers removal`() {
        server.sets = ShareResult.Ended(expired = false)
        show()
        compose.onNodeWithText(text(R.string.share_ended_title)).assertExists()
        compose.onNodeWithText(text(R.string.share_revoked_text, "Anna")).assertExists()
        compose.onNodeWithTag("share-remove").performScrollTo().performClick()
        compose.onNodeWithText(text(R.string.share_remove_title)).assertExists()
        compose.onNode(hasText(text(R.string.share_remove)) and hasAnyAncestor(isDialog())).performClick()
        assertEquals(1, removed)
    }

    @Test
    fun `purchase cost only where the share sends it`() {
        show()
        compose.onNodeWithTag("share-tab-finances").performClick()
        compose.waitForIdle()
        compose.onNodeWithText(text(R.string.share_market_value), substring = true).assertExists()
        compose.onNodeWithText(text(R.string.share_cost_basis), substring = true).assertDoesNotExist()

        server.finances = ShareResult.Ok(FakeShares.finances(costBasis = Money(5_000_000)))
        compose.onNodeWithTag("share-tab-sets").performClick()
        compose.onNodeWithTag("share-tab-finances").performClick()
        compose.waitForIdle()
        compose.onNodeWithText(text(R.string.share_cost_basis), substring = true).assertExists()
    }

    @Test
    fun `a network failure offers try again, and trying again asks the server anew`() {
        server.sets = ShareResult.Network
        show()
        compose.onNodeWithText(text(R.string.error_offline_title)).assertExists()
        val before = server.calls.count { it.startsWith("sets") }
        compose.onNodeWithText(text(R.string.common_retry)).performScrollTo().performClick()
        compose.waitForIdle()
        assertTrue("retry asked nothing: ${server.calls}", server.calls.count { it.startsWith("sets") } > before)
    }

    @Test
    fun `a longer list loads its next page once its end scrolls into view, then asks no more`() {
        val first = (1..30).map { SharedSet("750%02d-1".format(it), "Set $it", 2020, "Probe", 50, 1, "N", null) }
        server.sets = ShareResult.Ok(SharePage(first, 31))
        server.laterSets = ShareResult.Ok(SharePage(listOf(SharedSet("75099-1", "Letztes Set", 2021, "Probe", 50, 1, "N", null)), 31))
        show()
        assertFalse("page 2 asked before the end was in view: ${server.calls}", "sets 2" in server.calls)
        // Banner, tabs, search, 30 rows and the „more“ item: the last index is the end of the list.
        compose.onNodeWithTag("share-list").performScrollToIndex(33)
        compose.waitForIdle()
        assertTrue("page 2 not asked: ${server.calls}", "sets 2" in server.calls)
        compose.onNodeWithTag("share-list").performScrollToNode(hasText("Letztes Set"))
        compose.onNodeWithTag("share-more").assertDoesNotExist()
        assertEquals("no page after the last", 2, server.calls.count { it.startsWith("sets") })
    }

    @Test
    fun `pulling the list down asks the share anew`() {
        show()
        compose.onNodeWithTag("share-list").performTouchInput { swipeDown() }
        compose.waitForIdle()
        assertEquals("info and first page again: ${server.calls}", 2, server.calls.count { it == "info" })
        assertEquals(2, server.calls.count { it == "sets 1" })
        compose.onNodeWithText("Geteiltes Set").assertExists()
    }
}
