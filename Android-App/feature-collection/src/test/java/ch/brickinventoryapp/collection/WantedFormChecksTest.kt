package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.screens.WantedItemAddDialog
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The wish dialog has one field, so it is checked on sending (as LocationFormChecksTest): „Auf die Merkliste“
 * stays tappable, puts the focus into the empty number with its error in the semantics and sends nothing;
 * a bare name gets the „pick a suggestion“ sentence instead.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  onConfirm without checks.submit() → red “… the focus goes into the number” (not focused)
 *
 * Counter-checks (planned, verify in test phase):
 *   B  SetNumberField without checked() → red “… the focus goes into the number” (no error semantics)
 *   C  onConfirm creating without the numberError() check → red “a bare name is not sent”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class WantedFormChecksTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val created = mutableListOf<String>()

    private fun show() = compose.setContent {
        BrickInventoryManagerTheme {
            WantedItemAddDialog(
                householdMembers = emptyList(),
                defaultCondition = Condition.NEW,
                onDismiss = {},
                createOn = { number, _, _ -> created += number },
                suggest = { emptyList() },
            )
        }
    }

    private val number
        get() = compose.onNode(hasSetTextAction() and hasText(ctx.getString(R.string.gallery_set_by_number_or_name)))

    private fun error(): String? = number.fetchSemanticsNode().config.getOrNull(SemanticsProperties.Error)

    private fun send() =
        compose.onNode(hasText(ctx.getString(R.string.wanted_add_submit)) and hasClickAction() and hasAnyAncestor(isDialog()))
            .assertIsEnabled().performClick()

    @Test
    fun `the button stays tappable, the focus goes into the number and nothing is sent`() {
        show()
        send()
        compose.waitForIdle()
        number.assertIsFocused()
        assertEquals(ctx.getString(R.string.record_number_missing), error())
        assertEquals(emptyList<String>(), created)
    }

    @Test
    fun `a bare name is not sent and says to pick a suggestion`() {
        show()
        number.performTextInput("Falcon")
        send()
        compose.waitForIdle()
        assertEquals(ctx.getString(R.string.record_number_pick), error())
        assertEquals("a bare name is not sent", emptyList<String>(), created)
    }
}
