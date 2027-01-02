package ch.brickinventoryapp.login

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import ch.brickinventoryapp.login.ui.SetupCheck
import ch.brickinventoryapp.login.ui.screens.SetupScreen
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The address field judges only once the input is done: „brick fritz“ on the way to „brick.fritz.box“ is no error yet; after
 * „Weiter“ (here the keyboard's Done) it is. What „Weiter“ found is said with the way on: change the
 * address, or save an unreachable one anyway; at a server that is not ours only the change.
 *
 * Counter-checks (seen red):
 *   AddressCard showing the error regardless of `touched` → red “no error while typing”
 *   CheckResult without the „Trotzdem speichern“ button → red “an unreachable address can be saved anyway”
 *   the field enabled during the check, or no button for onCancelCheck → red “a running check holds the address …”
 *   setupError() back to addressError() → red “a scheme on its way …” (it is asked as a host named https)
 *   `touched` starting at false for a stored address → red “a stored http address says at once why it no longer works”
 */
@RunWith(RobolectricTestRunner::class)
class SetupAddressTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val ctx get() = compose.activity
    private var check by mutableStateOf<SetupCheck>(SetupCheck.Idle)
    private val asked = mutableListOf<String>()
    private val anyway = mutableListOf<String>()
    private var cancelled = 0

    private fun showSetup(stored: String = "") = compose.setContent {
        BrickInventoryManagerTheme {
            SetupScreen(
                currentUrl = stored,
                onSave = { asked += it },
                addresses = NetworkAddressRules,
                development = false,
                check = check,
                onSaveAnyway = { anyway += it },
                onEdit = { check = SetupCheck.Idle },
                onCancelCheck = { cancelled++ }
            )
        }
    }

    private fun exists(id: Int) = compose.onAllNodes(hasText(ctx.getString(id)), useUnmergedTree = true)
        .fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `no error while typing, the error after the input is done`() {
        showSetup()
        val field = compose.onNode(hasSetTextAction())
        field.performTextInput("brick fritz")
        compose.waitForIdle()
        assertEquals("no error while typing", false, exists(R.string.setup_url_extra))
        field.performImeAction()
        compose.waitForIdle()
        assertEquals("after Done the field says what is wrong", true, exists(R.string.setup_url_extra))
        assertEquals("an unreadable address is not asked", emptyList<String>(), asked)
    }

    @Test
    fun `a stored http address says at once why it no longer works`() {
        showSetup(stored = "http://nas:3000")
        compose.waitForIdle()
        assertEquals(true, exists(R.string.setup_plaintext_declined))
    }

    @Test
    fun `an unreachable address can be saved anyway, a foreign server only changed`() {
        showSetup()
        compose.onNode(hasSetTextAction()).performTextInput("brick.example.org")
        compose.onNodeWithText(ctx.getString(R.string.setup_continue)).performScrollTo().performClick()
        assertEquals(listOf("https://brick.example.org"), asked)

        check = SetupCheck.NotFound
        compose.waitForIdle()
        assertEquals(true, exists(R.string.setup_address_not_found))
        compose.onNodeWithText(ctx.getString(R.string.setup_save_anyway)).performScrollTo().performClick()
        assertEquals("an unreachable address can be saved anyway", listOf("https://brick.example.org"), anyway)

        check = SetupCheck.NotBrickInventory
        compose.waitForIdle()
        assertEquals(true, exists(R.string.setup_not_brickinventory))
        assertEquals("not ours: no saving anyway", false, exists(R.string.setup_save_anyway))
        compose.onNodeWithText(ctx.getString(R.string.setup_change_address)).performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals("changing clears the finding", SetupCheck.Idle, check)
    }

    @Test
    fun `a running check holds the address and can be cancelled`() {
        showSetup()
        compose.onNode(hasSetTextAction()).performTextInput("brick.example.org")
        check = SetupCheck.Running
        compose.waitForIdle()
        compose.onNodeWithText("brick.example.org", substring = true).assertIsNotEnabled()
        compose.onNodeWithText(ctx.getString(R.string.common_cancel)).performScrollTo().performClick()
        assertEquals(1, cancelled)
        check = SetupCheck.Idle
        compose.waitForIdle()
        compose.onNodeWithText("brick.example.org", substring = true).assertIsEnabled()
        assertEquals("no way to cancel without a check", false, exists(R.string.common_cancel))
    }

    @Test
    fun `a scheme on its way to an address is not asked`() {
        showSetup()
        val field = compose.onNode(hasSetTextAction())
        for (half in listOf("https", "https:", "https://", "http:/")) {
            field.performTextReplacement(half)
            field.performImeAction()
            compose.waitForIdle()
            assertEquals("“$half” says what is wrong", true, exists(R.string.setup_url_unreadable))
        }
        assertEquals(emptyList<String>(), asked)
    }
}
