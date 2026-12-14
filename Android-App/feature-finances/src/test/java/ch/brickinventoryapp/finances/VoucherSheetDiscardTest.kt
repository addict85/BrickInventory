package ch.brickinventoryapp.finances

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import ch.brickinventoryapp.finances.ui.VoucherUiState
import ch.brickinventoryapp.finances.ui.screens.VoucherFormSheet
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A tap on the scrim closes an untouched voucher form at once; once number, PIN, amount or a PDF are in it,
 * it asks first and closes only on „Verwerfen“.
 *
 * Counter-check (seen red): confirmValueChange that always returns true (no question)
 *   → red “a filled-in form is not closed by a stray tap”.
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w411dp-h891dp-port")
class VoucherSheetDiscardTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private var state by mutableStateOf(VoucherUiState())
    private var open by mutableStateOf(true)
    private var closed = 0

    private fun text(id: Int) = compose.activity.getString(id)

    private fun show() {
        compose.setContent {
            BrickInventoryManagerTheme {
                if (open) {
                    VoucherFormSheet(
                        uiState = state,
                        pdfSelected = false,
                        onField = { n, p, a, c ->
                            state = state.copy(
                                number = n ?: state.number, pin = p ?: state.pin,
                                amount = a ?: state.amount, currency = c ?: state.currency
                            )
                        },
                        onPdfChoose = {},
                        onSave = {},
                        onClose = {
                            closed++
                            open = false
                        },
                    )
                }
            }
        }
        compose.waitForIdle()
    }

    /**
     * The scrim's own click action (Material names it „Close sheet“ for TalkBack): a touch in its middle
     * would land on the fully open sheet.
     */
    private fun tapScrim() {
        compose.onNode(
            SemanticsMatcher("scrim") { node ->
                node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().any { it.contains("sheet", ignoreCase = true) }
            } and hasClickAction()
        ).performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
    }

    private fun asks() = compose.onAllNodesWithText(text(R.string.record_discard_title)).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `an untouched form closes on a tap outside`() {
        show()
        tapScrim()
        assertEquals("an untouched form closes without a question", 1, closed)
    }

    @Test
    fun `a filled-in form asks before it is discarded`() {
        show()
        compose.runOnUiThread { state = state.copy(number = "6061 2345", pin = "4711") }
        compose.waitForIdle()
        tapScrim()
        assertEquals("a filled-in form is not closed by a stray tap", 0, closed)
        assertTrue("it asks first", asks())
        compose.onNode(hasText(text(R.string.record_discard)) and hasClickAction()).performClick()
        compose.waitForIdle()
        assertEquals("„Verwerfen“ closes it", 1, closed)
    }
}
