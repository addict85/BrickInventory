package ch.brickinventoryapp.finances

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import ch.brickinventoryapp.finances.ui.VoucherUiState
import ch.brickinventoryapp.finances.ui.screens.VoucherCardActions
import ch.brickinventoryapp.finances.ui.screens.VouchersCard
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The vouchers page without vouchers: a server error names the heading and advice of its
 * class and offers a retry; the empty list says as a heading that there
 * are none yet, and underneath, what the page is for.
 *
 * Counter-checks (measured red as patches, Robolectric, in CI):
 *   voucher-error-without-class  ErrorHint without failure.kind → red “a server error …”
 *   voucher-empty-sentence-only       empty state again only the gray line → red “without vouchers …”
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "de-rCH")
class VoucherEmptyAndErrorTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun text(id: Int) = compose.activity.getString(id)

    private fun show(uiState: VoucherUiState, onAgain: () -> Unit = {}) {
        compose.setContent {
            BrickInventoryManagerTheme {
                VouchersCard(
                    uiState = uiState,
                    actions = object : VoucherCardActions {
                        override fun reload() = onAgain()
                    }
                )
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `a server error names the advice of its class and reloads on request`() {
        var again = 0
        show(VoucherUiState(fetch = Load.Failure(ErrorClass.SERVER, Message.Text("Serverfehler (502)")))) { again++ }
        compose.onNodeWithText(text(R.string.error_server_title)).fetchSemanticsNode("heading of the class missing")
        compose.onNodeWithText(text(R.string.error_server_text)).fetchSemanticsNode("advice of the class missing")
        compose.onNodeWithText("Serverfehler (502)").fetchSemanticsNode("the server's sentence is missing")
        compose.onNodeWithText(text(R.string.common_retry)).performClick()
        assertEquals(1, again)
    }

    @Test
    fun `without vouchers a heading stands and below it what the page is for`() {
        show(VoucherUiState())
        val title = compose.onNodeWithText(text(R.string.vouchers_empty)).fetchSemanticsNode("title missing")
        assertTrue(
            "“Noch keine Gutscheine” is not a heading",
            title.config.getOrNull(SemanticsProperties.Heading) != null
        )
        compose.onNodeWithText(text(R.string.vouchers_empty_hint)).fetchSemanticsNode("explanation missing")
    }
}
