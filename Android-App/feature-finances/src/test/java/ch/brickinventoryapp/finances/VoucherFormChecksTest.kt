package ch.brickinventoryapp.finances

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.finances.ui.VoucherUiState
import ch.brickinventoryapp.finances.ui.screens.VoucherFormSheet
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The voucher form checks number and amount as they are left and on „Speichern“: leaving the empty number
 * says what is missing, „Speichern“ stays tappable, puts the focus into the first missing field with its error
 * in the semantics, and saves nothing.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   B  onConfirm without checks.submit() → red “… the focus goes into the number” (not focused)
 *
 * Counter-checks (planned, verify in test phase):
 *   A  VoucherNumberField without checked() → red “leaving the empty number marks it”
 *   C  onConfirm saving without the voucherError() check → red “… nothing is saved”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class VoucherFormChecksTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private var saved = 0
    private var state by mutableStateOf(VoucherUiState())

    private fun show() = compose.setContent {
        BrickInventoryManagerTheme {
            VoucherFormSheet(
                uiState = state,
                pdfSelected = false,
                onField = { number, pin, amount, currency ->
                    state = state.copy(
                        number = number ?: state.number,
                        pin = pin ?: state.pin,
                        amount = amount ?: state.amount,
                        currency = currency ?: state.currency,
                    )
                },
                onPdfChoose = {},
                onSave = { saved++ },
                onClose = {},
            )
        }
    }

    private fun field(label: Int): SemanticsNodeInteraction = compose.onNode(hasSetTextAction() and hasText(ctx.getString(label)))

    private fun error(label: Int): String? = field(label).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Error)

    @Test
    fun `leaving the empty number marks it, an untouched amount does not scold`() {
        show()
        assertNull("untouched", error(R.string.vouchers_number))
        field(R.string.vouchers_number).performClick()
        field(R.string.vouchers_amount).performClick()
        compose.waitForIdle()
        assertEquals("leaving the empty number marks it", ctx.getString(R.string.vouchers_number_missing), error(R.string.vouchers_number))
        assertNull("the amount was not left yet", error(R.string.vouchers_amount))
    }

    @Test
    fun `Speichern stays tappable, the focus goes into the number and nothing is saved`() {
        show()
        compose.onNode(hasText(ctx.getString(R.string.settings_save)) and hasClickAction()).assertIsEnabled().performClick()
        compose.waitForIdle()
        field(R.string.vouchers_number).assertIsFocused()
        assertEquals(ctx.getString(R.string.vouchers_number_missing), error(R.string.vouchers_number))
        assertEquals("nothing is saved", 0, saved)
    }
}
