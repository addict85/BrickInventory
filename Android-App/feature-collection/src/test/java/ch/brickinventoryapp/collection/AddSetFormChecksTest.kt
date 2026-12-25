package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.screens.AddSetDialog
import ch.brickinventoryapp.model.domain.EntryRequest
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
 * Adding a set checks the set number as it is left and on „Hinzufügen“: leaving it empty says what is missing,
 * the button stays tappable, puts the focus into the number with its error in the semantics, and adds nothing.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   B  submit() without checks.submit() → red “… the focus goes into the set number” (not focused)
 *
 * Counter-checks (planned, verify in test phase):
 *   A  SetNumberField without checked() → red “leaving the empty set number marks it”
 *   C  submit() adding without the numberError() check → red “… nothing is added”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class AddSetFormChecksTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val added = mutableListOf<EntryRequest>()

    private fun show() = compose.setContent {
        BrickInventoryManagerTheme { AddSetDialog(onDismiss = {}, onAdd = { added += it }, immediatelyFocus = false) }
    }

    private fun field(label: Int): SemanticsNodeInteraction = compose.onNode(hasSetTextAction() and hasText(ctx.getString(label)))

    private fun error(): String? = field(R.string.gallery_set_number).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Error)

    @Test
    fun `leaving the empty set number marks it, an untouched one does not scold`() {
        show()
        assertNull("untouched", error())
        field(R.string.gallery_set_number).performClick()
        field(R.string.gallery_purchase_price).performClick()
        compose.waitForIdle()
        assertEquals("leaving the empty set number marks it", ctx.getString(R.string.record_number_missing), error())
    }

    @Test
    fun `Hinzufuegen stays tappable, the focus goes into the set number and nothing is added`() {
        show()
        compose.onNode(hasText(ctx.getString(R.string.gallery_add)) and hasClickAction() and hasAnyAncestor(isDialog()))
            .assertIsEnabled().performClick()
        compose.waitForIdle()
        field(R.string.gallery_set_number).assertIsFocused()
        assertEquals(ctx.getString(R.string.record_number_missing), error())
        assertEquals("nothing is added", emptyList<EntryRequest>(), added)
    }
}
