package ch.brickinventoryapp.login

import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.login.ui.screens.SetupScreen
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The server address checks itself as it is left and on „Weiter“: leaving it empty says what is missing,
 * „Weiter“ stays tappable without an address, puts the focus into the field with its error in the semantics,
 * and asks nothing.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   C  save() without checks.submit() → red “… the focus goes into the address” (not focused)
 *
 * Counter-checks (planned, verify in test phase):
 *   A  the address field without checked() → red “leaving the empty address marks it”
 *   B  ContinueButton locked again until the address is valid → red “Weiter stays tappable …”
 *   D  save() asking without the blank check → red “… nothing is asked”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class SetupFormChecksTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val asked = mutableListOf<String>()

    /** With a second field outside the screen, so that the address can be left. */
    private fun show() = compose.setContent {
        BrickInventoryManagerTheme {
            Column {
                OutlinedTextField("", {}, label = { Text("elsewhere") })
                SetupScreen(currentUrl = "", onSave = { asked += it }, addresses = NetworkAddressRules, development = false)
            }
        }
    }

    private fun address(): SemanticsNodeInteraction =
        compose.onNode(hasSetTextAction() and hasText(ctx.getString(R.string.setup_url_label)))

    private fun error(): String? = address().fetchSemanticsNode().config.getOrNull(SemanticsProperties.Error)

    @Test
    fun `leaving the empty address marks it, an untouched one does not scold`() {
        show()
        assertNull("untouched", error())
        address().performScrollTo().performClick()
        compose.onNode(hasSetTextAction() and hasText("elsewhere")).performClick()
        compose.waitForIdle()
        assertEquals("leaving the empty address marks it", ctx.getString(R.string.setup_url_missing), error())
    }

    @Test
    fun `Weiter stays tappable, the focus goes into the address and nothing is asked`() {
        show()
        compose.onNode(hasText(ctx.getString(R.string.setup_continue)) and hasClickAction())
            .performScrollTo().assertIsEnabled().performClick()
        compose.waitForIdle()
        address().assertIsFocused()
        assertNotNull("the error is in the semantics", error())
        assertEquals("nothing is asked", emptyList<String>(), asked)
    }
}
