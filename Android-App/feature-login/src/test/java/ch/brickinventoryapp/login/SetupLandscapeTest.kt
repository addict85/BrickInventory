package ch.brickinventoryapp.login

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import ch.brickinventoryapp.login.ui.screens.SetupScreen
import ch.brickinventoryapp.network.util.NetworkAddressRules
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
 * The first setup on a phone in landscape: brand and form side by side, „Weiter“ pinned at the bottom of the
 * form's column, on screen without scrolling, and it asks the address.
 *
 * Counter-check (17.12.2026, to be seen red in the next run): SetupScreen without `pinned` (the button back in
 * the card) → red “„Weiter“ ends at …”.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "de-rCH-w891dp-h411dp-land-xxhdpi")
class SetupLandscapeTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun `in landscape Weiter is on screen without scrolling`() {
        val asked = mutableListOf<String>()
        compose.setContent {
            BrickInventoryManagerTheme {
                SetupScreen(
                    currentUrl = "https://brick.fritz.box",
                    onSave = { asked += it },
                    addresses = NetworkAddressRules,
                    development = false,
                )
            }
        }
        compose.waitForIdle()
        val button = compose.onNode(hasText(compose.activity.getString(R.string.setup_continue)) and hasClickAction())
        val height = compose.onRoot().fetchSemanticsNode().boundsInRoot.height
        val bounds = button.fetchSemanticsNode().boundsInRoot
        assertTrue("„Weiter“ ends at ${bounds.bottom} of $height", bounds.top >= 0f && bounds.bottom <= height + 0.5f)
        button.performClick()
        compose.waitForIdle()
        assertEquals("„Weiter“ asks the address", listOf("https://brick.fritz.box"), asked)
    }
}
