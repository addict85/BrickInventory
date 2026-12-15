package ch.brickinventoryapp.share

import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.dataapi.share.SharedSetDetail
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PurchaseView
import ch.brickinventoryapp.model.domain.SetPriceView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.screens.SharedSetScreen
import ch.brickinventoryapp.share.ui.viewmodel.SharedSetState
import ch.brickinventoryapp.share.ui.viewmodel.SharedSetViewModel
import ch.brickinventoryapp.share.ui.viewmodel.address
import ch.brickinventoryapp.ui.components.ZOOM_DIALOG_TAG
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.lang.reflect.Proxy

/**
 * A shared set's detail through the real ViewModel against an in-memory server, built from the owner's set
 * detail: figures, value tiles, the price section, the purchases and the instructions; a PDF to the app's viewer
 * as this share's, the owner's own through its own route, a page without a file to the browser, the image to the
 * zoom; and none of the owner's controls that change the set.
 *
 * Counter-checks (15.12.2026, each alone, then reverted):
 *   A  SharedSetScreen's open() sending every instruction to the browser → red „a PDF opens in the viewer …“
 *   B  SharedSetViewModel.pdf() without instruction.manual → red „the owner's own PDF …“ (the catalog's route)
 *   C  SharedPdf.address() always with "instructions" → red: the same test
 *   D  the empty list without its sentence → red „a set without instructions says so“
 *   E  AcquisitionSummarySection given an edit lambda again → red „the owner's detail without …“ (edit button)
 *   F  setDetailHeroImage with onZoom = {} → red „the set's image opens the app's zoom“
 *   G  AreaFailure without the share's own sentence for a gone session → red „a gone session …“
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SharedSetScreenTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val guest = GuestHarness(compose, { compose.activity })
    private val server = guest.server
    private val opened = mutableListOf<SharedPdf>()

    /** Lets every https address go to the browser, as the app's rules do for a public page. */
    private val addresses = Proxy.newProxyInstance(
        AddressRules::class.java.classLoader,
        arrayOf(AddressRules::class.java)
    ) { _, method, args ->
        when {
            method.name == "external" -> (args?.get(0) as? String)?.takeIf { it.startsWith("https://") }
            method.returnType == Boolean::class.javaPrimitiveType -> false
            else -> null
        }
    } as AddressRules

    private fun show() {
        val vm = SharedSetViewModel(server, SavedStateHandle(mapOf("id" to "s1", "setNumber" to "75001-1")))
        val env = guest.env()
        compose.setContent {
            BrickInventoryManagerTheme {
                val detail by vm.detail.collectAsStateWithLifecycle()
                val history by vm.history.collectAsStateWithLifecycle()
                val purchases by vm.purchases.collectAsStateWithLifecycle()
                SharedSetScreen(
                    SharedSetState(detail, history, purchases),
                    vm.setNumber,
                    env,
                    addresses,
                    { opened += vm.pdf(it) },
                    vm::retry,
                    {}
                )
            }
        }
        compose.waitForIdle()
    }

    private fun scrollTo(text: String) = compose.onNodeWithTag("shared-set").performScrollToNode(hasText(text, substring = true))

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
        server.set = ShareResult.Ok(SharedSetDetail(FakeShares.aSet("75001-1", "Wieder da"), SetPriceView("75001-1", CurrencyCode.CHF), null, emptyList()))
        compose.onNodeWithText(guest.text(R.string.common_retry)).performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(2, server.calls.count { it.startsWith("set ") })
        compose.onNodeWithText("Wieder da").assertExists()
    }
}
