package ch.brickinventoryapp.share

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.model.data.SparePartChoice
import ch.brickinventoryapp.resources.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The guest's parts, minifigures, wishlist and finances through the real ViewModel against an in-memory server:
 * each with the owner's elements (counters, filters, sort, rows, period buttons), its taps leading to the share's
 * detail pages and its filters going to the server, and none of the owner's controls that record or change.
 *
 * Counter-checks (15.12.2026, each alone, then reverted):
 *   A  GuestParts' spare choice calling actions.color → red „the parts tab …“ (spare stays ALL on the wire)
 *   B  GuestParts without PartsMetrics → red: the same test (no counter chip)
 *   C  PartCard given no click (onClick = null) → red: the same test (nothing opened)
 *   D  GuestWanted's chips calling sort instead of condition → red „the wishlist …“ (no „wanted U“ call)
 *   E  GuestFinances' PortfolioChart with onPeriodChange = {} → red „the finances …“ (no second overview)
 *   F  GuestFinances' set rows with onSetClick = {} → red: the same test (nothing opened)
 *   G  GuestMinifigs' SearchWithFilter with the owner's `scanOn = {}` → red „the minifigures …“ (scanner found)
 *   H  GuestFinances listing no failed part → red „a finance part that failed …“
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class GuestAreasTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val guest = GuestHarness(compose, { compose.activity })
    private val server = guest.server

    /** The finances' one list on a phone: overview and rows in one column. */
    private fun rows() = compose.onAllNodes(hasScrollToNodeAction())[0]

    private fun noneOf(vararg writes: Int) {
        for (write in writes) compose.onNode(hasText(guest.text(write)) or hasContentDescription(guest.text(write))).assertDoesNotExist()
    }

    @Test
    fun `the parts tab shows the owner's counters, filters and tiles, and its filters go to the server`() {
        server.share = server.share.copy(views = setOf(SharedView.PARTS))
        guest.show()
        compose.onNodeWithText(
            compose.activity.resources.getQuantityString(R.plurals.parts_stat_types, 1, "1"),
            substring = true
        ).assertExists()
        compose.onNodeWithText("Stein 2x4", substring = true).performClick()
        assertEquals(listOf("part 3001 5"), guest.open.opened)
        compose.onNodeWithContentDescription(guest.text(R.string.filter_button)).performClick()
        compose.onNodeWithText(guest.text(R.string.parts_filter_spare)).performClick()
        compose.waitForIdle()
        assertEquals(SparePartChoice.ONLY, server.lastPartsQuery?.spare)
        noneOf(R.string.parts_add)
    }

    @Test
    fun `the minifigures show the owner's counters and tiles and open their detail`() {
        server.share = server.share.copy(views = setOf(SharedView.MINIFIGS))
        guest.show()
        compose.onNodeWithText(
            compose.activity.resources.getQuantityString(R.plurals.minifigs_stat_types, 1, "1"),
            substring = true
        ).assertExists()
        compose.onNodeWithText("Battle Droid", substring = true).performClick()
        assertEquals(listOf("minifig sw0001a"), guest.open.opened)
        noneOf(R.string.minifigs_add, R.string.gallery_scan_barcode)
    }

    @Test
    fun `the wishlist shows the owner's rows and condition chips, without add or scanner`() {
        server.share = server.share.copy(views = setOf(SharedView.WANTED))
        guest.show()
        compose.onNodeWithText("AT-AT", substring = true).assertExists()
        compose.onNodeWithText(guest.text(R.string.condition_used)).performClick()
        compose.waitForIdle()
        assertTrue("condition not asked: ${server.calls}", server.calls.any { it.startsWith("wanted U") })
        compose.onNodeWithText("AT-AT", substring = true).performClick()
        assertEquals(listOf("wanted 75313-1 N"), guest.open.opened)
        noneOf(R.string.wanted_add_title, R.string.gallery_scan_barcode)
    }

    @Test
    fun `the finances show the owner's hero, period buttons and rows, and a row opens its set`() {
        server.share = server.share.copy(views = setOf(SharedView.FINANCES))
        guest.show()
        compose.onNodeWithTag("guest-finances").assertExists()
        compose.onNodeWithText(guest.text(R.string.finance_stat_value)).assertExists()
        assertEquals(1, server.calls.count { it == "overview month" })
        compose.onNodeWithText(guest.text(R.string.chart_period_year)).performClick()
        compose.waitForIdle()
        assertTrue("period not asked: ${server.calls}", "overview year" in server.calls)
        rows().performScrollToNode(hasText("Geteiltes Set", substring = true))
        compose.onNode(hasText("Geteiltes Set", substring = true)).performClick()
        assertEquals(listOf("set 75001-1"), guest.open.opened)
    }

    @Test
    fun `a finance part that failed is said beside what still shows`() {
        server.share = server.share.copy(views = setOf(SharedView.FINANCES))
        server.overview = ShareResult.Network
        guest.show()
        compose.onNodeWithText(guest.text(R.string.error_offline_title), substring = true).assertExists()
        rows().performScrollToNode(hasText("Geteiltes Set", substring = true))
    }

    @Test
    fun `a gallery that is not shared is not asked, the first shared area opens`() {
        server.share = server.share.copy(views = setOf(SharedView.WANTED, SharedView.FINANCES))
        guest.show()
        assertTrue("sets asked: ${server.calls}", server.calls.none { it.startsWith("sets") })
        compose.onNodeWithTag("guest-bar-wanted").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("guest-wanted").performScrollToNode(hasText("AT-AT", substring = true))
    }
}
