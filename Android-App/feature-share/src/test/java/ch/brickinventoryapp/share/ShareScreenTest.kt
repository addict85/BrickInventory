package ch.brickinventoryapp.share

import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.SetSort
import ch.brickinventoryapp.model.domain.TilePrice
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.ReceivedViewModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.time.Duration

/**
 * One share as the guest sees it, through the real ViewModel against an in-memory server: the owner's bar with
 * only the shared areas, the owner's gallery (search, filter, sort, counters, tiles, loading further) without a
 * control that records or changes anything, the end of a share, a view taken back and a failure with retry.
 *
 * Counter-checks (15.12.2026, each alone, then reverted):
 *   A  ShareScreen's bar from BAR without the filter on the shared views → red „only the shared areas …“
 *      (the wishlist destination is there)
 *   B  GuestGallery's SearchWithFilter with the owner's `scanOn = {}` → red „the owner's gallery without a
 *      control …“ (the scanner's button is there)
 *   C  GuestGallery without the GalleryMetrics row → red „the owner's gallery …“ (no „1 Set“ chip)
 *   D  GuestPager.more() asking page 1 again → red „a longer gallery loads its next page …“
 *   E  loadMore() without its LaunchedEffect → red: the same test (page 2 never asked)
 *   F  ShareViewModel.hide() leaving the area in the bar → red „a view the owner took back …“
 *   G  WholeProblem without the remove button → red „an ended share …“
 *   H  GuestGallery's sorts without the purchase-price filter → red „without purchase prices the gallery …“
 *      (price sort offered)
 *   K  the banner's „end on this device“ with onClick = {} → red „ending the share on this device …“
 *   L  AreaFailure's offline hint with onRetry = {} → red „a network failure …“; problem() reading every
 *      ShareResult.Failure as Other (not by Outcome.Failure.transient) → red there too (no offline hint)
 *   M  ShareScreen without the collection switcher → red „two parts of the collection …“
 *   J  GuestGallery.theme filter calling search instead → red „theme and sort go to the server …“
 *   N  ReceivedViewModel.removeAll() calling [then] before the removals → red „sign-out with the shares …“
 *      (signed out while the share still stood)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ShareScreenTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val guest = GuestHarness(compose, { compose.activity })
    private val server = guest.server

    /** A destination of the owner's bottom bar: selectable, named by its label. */
    private fun bar(label: Int) = compose.onNode(isSelectable() and hasText(guest.text(label)))

    @Test
    fun `only the shared areas stand in the owner's bar`() {
        guest.show()
        compose.onNodeWithText(guest.text(R.string.share_banner, "Anna"), substring = true).assertExists()
        bar(R.string.nav_collection).assertExists()
        bar(R.string.nav_finance).assertExists()
        bar(R.string.nav_wanted_short).assertDoesNotExist()
        compose.onNodeWithTag("guest-collection").assertDoesNotExist()
    }

    @Test
    fun `two parts of the collection get the owner's switcher, and one area needs no bar`() {
        server.share = server.share.copy(views = setOf(SharedView.SETS, SharedView.MINIFIGS))
        guest.show()
        compose.onNodeWithTag("guest-collection").assertExists()
        bar(R.string.nav_collection).assertDoesNotExist()
    }

    @Test
    fun `the owner's gallery without a control that records or changes anything`() {
        guest.show()
        compose.onNodeWithText(guest.text(R.string.gallery_search_placeholder)).assertExists()
        compose.onNodeWithContentDescription(guest.text(R.string.filter_button)).assertExists()
        compose.onNode(hasContentDescription(guest.text(R.string.filter_section_sort), substring = true)).assertExists()
        compose.onNodeWithText(
            compose.activity.resources.getQuantityString(R.plurals.gallery_stat_sets, 1, "1"),
            substring = true
        ).assertExists()
        compose.onNodeWithText("Geteiltes Set").performClick()
        assertEquals(listOf("set 75001-1"), guest.open.opened)
        for (write in listOf(R.string.gallery_add_set, R.string.gallery_scan_barcode, R.string.gallery_add_manually)) {
            compose.onNode(hasText(guest.text(write)) or hasContentDescription(guest.text(write))).assertDoesNotExist()
        }
    }

    @Test
    fun `theme and sort go to the server as the owner's filters`() {
        guest.show()
        compose.onNodeWithContentDescription(guest.text(R.string.filter_button)).performClick()
        compose.onNodeWithText("Star Wars").performClick()
        compose.waitForIdle()
        assertEquals("Star Wars", server.lastSetsQuery?.theme)
        compose.onNode(hasSetTextAction()).performTextInput("rot")
        // The typed search waits in the ViewModel, on the main looper.
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(1))
        compose.waitForIdle()
        assertEquals("rot", server.lastSetsQuery?.search)
        assertEquals(SetSort.DEFAULT, server.lastSetsQuery?.sort)
    }

    @Test
    fun `without purchase prices the gallery offers no price sort and the tile no purchase amount`() {
        server.share = server.share.copy(showPurchasePrices = false)
        server.sets = ShareResult.Ok(
            FakeShares.page(listOf(FakeShares.aSet("75001-1", "Geteiltes Set")), prices = mapOf("75001-1" to TilePrice(Money.fromText("88.00"), null, "purchase"))),
        )
        guest.show()
        compose.onNodeWithText("88.00", substring = true).assertDoesNotExist()
        compose.onNode(hasContentDescription(guest.text(R.string.filter_section_sort), substring = true)).performClick()
        compose.onNodeWithText(guest.text(R.string.gallery_sort_name)).assertExists()
        compose.onNodeWithText(guest.text(R.string.gallery_sort_price_desc)).assertDoesNotExist()
    }

    @Test
    fun `a longer gallery loads its next page once its end scrolls into view, then asks no more`() {
        val first = (1..30).map { FakeShares.aSet("750%02d-1".format(it), "Set $it") }
        server.sets = ShareResult.Ok(FakeShares.page(first, total = 31))
        server.laterSets = ShareResult.Ok(FakeShares.page(listOf(FakeShares.aSet("75099-1", "Letztes Set")), total = 31))
        guest.show()
        assertFalse("page 2 asked before the end was in view: ${server.calls}", "sets 2" in server.calls)
        compose.onNodeWithTag("guest-sets").performScrollToIndex(31)
        compose.waitForIdle()
        assertTrue("page 2 not asked: ${server.calls}", "sets 2" in server.calls)
        compose.onNodeWithTag("guest-sets").performScrollToNode(hasText("Letztes Set"))
        compose.onNodeWithTag("guest-more").assertDoesNotExist()
        assertEquals("no page after the last", 2, server.calls.count { it.startsWith("sets") })
    }

    @Test
    fun `a view the owner took back leaves the bar and the next one opens`() {
        server.sets = ShareResult.ViewNotAllowed
        guest.show()
        bar(R.string.nav_collection).assertDoesNotExist()
        compose.onNodeWithTag("guest-finances").assertExists()
    }

    @Test
    fun `an ended share shows the notice and offers removal`() {
        server.sets = ShareResult.Ended(expired = false)
        guest.show()
        compose.onNodeWithText(guest.text(R.string.share_ended_title)).assertExists()
        compose.onNodeWithText(guest.text(R.string.share_revoked_text, "Anna")).assertExists()
        compose.onNodeWithTag("share-remove").performScrollTo().performClick()
        compose.onNode(hasText(guest.text(R.string.share_remove)) and hasAnyAncestor(isDialog())).performClick()
        assertEquals(1, guest.removed)
    }

    @Test
    fun `ending the share on this device asks first, then removes it`() {
        guest.show()
        compose.onNodeWithTag("share-end").performClick()
        compose.onNodeWithText(guest.text(R.string.share_remove_title)).assertExists()
        compose.onNode(hasText(guest.text(R.string.share_remove)) and hasAnyAncestor(isDialog())).performClick()
        assertEquals(1, guest.removed)
    }

    @Test
    fun `sign-out with the shares ends each one at its server before the account leaves`() {
        val vm = ReceivedViewModel(server)
        var leftWith: List<String>? = null
        vm.removeAll { leftWith = server.shares.value.map { it.id } }
        compose.waitForIdle()
        assertEquals(listOf("remove s1"), server.calls.filter { it.startsWith("remove") })
        assertEquals("the account left only after every share", emptyList<String>(), leftWith)
    }

    @Test
    fun `a network failure offers try again, and trying again asks the server anew`() {
        server.sets = ShareResult.Failure(Outcome.Failure.Network())
        guest.show()
        compose.onNodeWithText(guest.text(R.string.error_offline_title)).assertExists()
        val before = server.calls.count { it.startsWith("sets") }
        server.sets = ShareResult.Ok(FakeShares.page(listOf(FakeShares.aSet("75001-1", "Wieder da"))))
        compose.onNodeWithText(guest.text(R.string.common_retry)).performScrollTo().performClick()
        compose.waitForIdle()
        assertTrue("retry asked nothing: ${server.calls}", server.calls.count { it.startsWith("sets") } > before)
        compose.onNodeWithText("Wieder da").assertExists()
    }
}
