package ch.brickinventoryapp.share

import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.dataapi.share.SharedSetDetail
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PurchaseView
import ch.brickinventoryapp.model.domain.SetPriceView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.screens.SharedSetRoute
import ch.brickinventoryapp.share.ui.viewmodel.SharedSetViewModel
import ch.brickinventoryapp.share.ui.viewmodel.address
import ch.brickinventoryapp.ui.components.ZOOM_DIALOG_TAG
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.ui.util.fmtTag
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.time.Instant

/**
 * A shared set's detail through the real ViewModel against an in-memory server, built from the owner's set
 * detail: figures, value tiles, the price section, the purchases and the instructions; a PDF to the app's viewer
 * as this share's, the owner's own through its own route, a page without a file to the browser, the image to the
 * zoom; and none of the owner's controls that change the set.
 *
 * Counter-checks (15.12.2026, each alone, then reverted):
 *   A  SharedSetScreen's open() sending every instruction to the browser → red „a PDF opens in the viewer …“
 *   B  SetDetailLoads.pdf() without instruction.manual → red „the owner's own PDF …“ (the catalog's route)
 *   C  SharedPdf.address() always with "instructions" → red: the same test
 *   D  the empty list without its sentence → red „a set without instructions says so“
 *   E  AcquisitionSummarySection given an edit lambda again → red „the owner's detail without …“ (edit button)
 *   F  setDetailHeroImage with onZoom = {} → red „the set's image opens the app's zoom“
 *   G  AreaFailure without the share's own sentence for a gone session → red „a gone session …“
 *   H  SharedSetScreen's AreaFailure without Modifier.padding(inner) → red: the same test (hint under the bar)
 *   I  the own instruction's row naming i.url again → red „the owner's own PDF …“ (the guest route shows)
 *   J  (16.12.2026) details() showing the entry date only with purchases → red „the entry date stands as the owner's …“
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SharedSetScreenTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val guest = GuestHarness(compose, { compose.activity })
    private val server = guest.server
    private val opened = mutableListOf<SharedPdf>()

    private fun show() {
        val vm = SharedSetViewModel(server, SavedStateHandle(mapOf("id" to "s1", "setNumber" to "75001-1")))
        val env = guest.env()
        compose.setContent {
            BrickInventoryManagerTheme { SharedSetRoute(vm.loads, env, testAddresses, { pdf, _ -> opened += pdf }) {} }
        }
        compose.waitForIdle()
    }

    private fun scrollTo(text: String) =
        compose.onNode(
            hasScrollToNodeAction() and hasAnyAncestor(hasTestTag("shared-set"))
        ).performScrollToNode(hasText(text, substring = true))

    @Test
    fun `the owner's detail without a control that changes the set`() {
        server.purchases = ShareResult.Ok(listOf(PurchaseView(0, 1, purchasePrice = Money.fromText("99.00"), currency = CurrencyCode.CHF)))
        show()
        assertEquals(listOf("set s1 75001-1", "history 75001-1", "purchases 75001-1"), server.calls.filter { !it.startsWith("image") })
        scrollTo(guest.text(R.string.detail_pieces))
        scrollTo(guest.text(R.string.detail_section_details))
        scrollTo("99.00")
        for (write in listOf(R.string.detail_edit_prices, R.string.cd_qty_increase, R.string.cd_qty_decrease, R.string.detail_storage)) {
            compose.onNode(hasText(guest.text(write)) or hasContentDescription(guest.text(write))).assertDoesNotExist()
        }
        compose.onNode(hasContentDescription(guest.text(R.string.cd_set_delete, "Geteiltes Set"))).assertDoesNotExist()
    }

    @Test
    fun `a PDF opens in the viewer as this share's`() {
        show()
        scrollTo("Heft 1")
        compose.onNodeWithText("Heft 1").performClick()
        assertEquals(listOf(SharedPdf("s1", "75001-1", 7)), opened)
        assertNull("a PDF went to the browser", shadowOf(compose.activity).nextStartedActivity)
    }

    @Test
    fun `the owner's own PDF opens through its own route, though its id is also a catalog one`() {
        show()
        scrollTo("Eigenes Heft")
        compose.onNodeWithText("Eigenes Heft").performClick()
        assertEquals(listOf(SharedPdf("s1", "75001-1", 7, manual = true)), opened)
        assertEquals("/api/v2/share/sets/75001-1/uploads/7", opened.single().address())
        // Its row names the owner's server as the owner's own row does, never the guest's internal route.
        compose.onNode(
            hasText("https://brick.example", substring = true) and hasAnyAncestor(hasTestTag("shared-instruction-own-7")),
            useUnmergedTree = true
        )
            .assertExists()
        compose.onNode(hasText("/api/", substring = true), useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `a page without a file goes to the browser`() {
        show()
        scrollTo("Heft 2")
        compose.onNodeWithText("Heft 2").performClick()
        val started = shadowOf(compose.activity).nextStartedActivity
        assertEquals(Intent.ACTION_VIEW to "https://example.org/b", started?.action to started?.dataString)
        assertEquals(emptyList<SharedPdf>(), opened)
    }

    @Test
    fun `the set's image opens the app's zoom`() {
        server.set = ShareResult.Ok(
            SharedSetDetail(
                FakeShares.aSet("75001-1", "Geteiltes Set").copy(imageLocal = "/images/sets/75001-1.jpg"),
                SetPriceView("75001-1", CurrencyCode.CHF),
                null,
                emptyList(),
            ),
        )
        show()
        compose.onNode(hasContentDescription("Geteiltes Set") and androidx.compose.ui.test.hasClickAction()).performClick()
        compose.onNodeWithTag(ZOOM_DIALOG_TAG).assertExists()
    }

    @Test
    fun `the entry date stands as the owner's, also without purchase prices`() {
        val added = Instant.parse("2025-02-03T09:00:00Z")
        server.set = ShareResult.Ok(
            SharedSetDetail(
                FakeShares.aSet("75001-1", "Geteiltes Set").copy(addedAt = added),
                SetPriceView("75001-1", CurrencyCode.CHF),
                null,
                emptyList()
            )
        )
        show()
        scrollTo(guest.text(R.string.detail_added))
        compose.onNodeWithText(fmtTag(added)!!).assertExists()
    }

    @Test
    fun `a set without instructions says so`() {
        server.set = ShareResult.Ok(SharedSetDetail(FakeShares.aSet("75001-1", "Geteiltes Set"), SetPriceView("75001-1", CurrencyCode.CHF), null, emptyList()))
        show()
        scrollTo(guest.text(R.string.share_no_instructions))
    }

    @Test
    fun `a gone session shows why and trying again asks the server anew`() {
        server.set = ShareResult.SessionInvalid
        show()
        compose.onNodeWithText(guest.text(R.string.share_session_title)).assertExists()
        // Below the detail's top bar, as every state of the owner's pages: the hint keeps the Scaffold's padding.
        val hint = compose.onNode(hasScrollAction() and hasAnyDescendant(hasText(guest.text(R.string.share_session_title))))
            .fetchSemanticsNode().boundsInRoot
        val bar = compose.onNode(isHeading() and hasText("75001-1")).fetchSemanticsNode().boundsInRoot
        assertTrue("the hint starts under the bar ($hint, bar $bar)", hint.top >= bar.bottom)
        server.set = ShareResult.Ok(SharedSetDetail(FakeShares.aSet("75001-1", "Wieder da"), SetPriceView("75001-1", CurrencyCode.CHF), null, emptyList()))
        compose.onNodeWithText(guest.text(R.string.common_retry)).performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(2, server.calls.count { it.startsWith("set ") })
        compose.onNodeWithText("Wieder da").assertExists()
    }
}
