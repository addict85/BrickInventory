package ch.brickinventoryapp.account

import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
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
import androidx.compose.ui.test.performTextClearance
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.ui.AccountUiState
import ch.brickinventoryapp.account.ui.screens.AccountCard
import ch.brickinventoryapp.model.domain.ProfileView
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
 * Profile and password check their fields as they are left and on sending: a name emptied and left says what
 * is missing, „Passwort ändern“ stays tappable, puts the focus into the new password with its error in the
 * semantics and changes nothing; an emptied name keeps „Profil speichern“ from saving.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   B  PasswordSwitchFields' new field without checked() → red “leaving the empty new password marks it”
 *
 * Counter-checks (planned, verify in test phase):
 *   A  the username field without checked() → red “leaving the emptied name marks it”
 *   C  PasswordSwitchCheck.submit() calling next without form.submit() → red “… the password is not changed”
 *   D  the profile button saving without profileChecks.submit() → red “an emptied name is not saved”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class AccountFormChecksTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val calls = mutableListOf<String>()
    private val profile = ProfileView(1, "brickfan", "fan@example.org", "Erika", "Muster", emailConfirmed = true)

    private fun show() = compose.setContent {
        BrickInventoryManagerTheme {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                AccountCard(
                    AccountUiState(profile = profile),
                    onSave = { name, _, _, _ -> calls += "save $name" },
                    passkeyCount = 0,
                    onPassword = { _, _ -> calls += "password" },
                    onMessageRoute = {},
                )
            }
        }
    }

    private fun field(label: Int): SemanticsNodeInteraction =
        compose.onNode(hasSetTextAction() and hasText(ctx.getString(label))).performScrollTo()

    private fun error(label: Int): String? = field(label).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Error)

    private fun button(label: Int) = compose.onNode(hasText(ctx.getString(label)) and hasClickAction()).performScrollTo()

    @Test
    fun `leaving the emptied name marks it`() {
        show()
        assertNull("untouched", error(R.string.login_username))
        field(R.string.login_username).performClick().performTextClearance()
        field(R.string.register_email).performClick()
        compose.waitForIdle()
        assertEquals("leaving the emptied name marks it", ctx.getString(R.string.login_username_missing), error(R.string.login_username))
    }

    @Test
    fun `an emptied name is not saved and takes the focus`() {
        show()
        field(R.string.login_username).performTextClearance()
        button(R.string.account_save).performClick()
        compose.waitForIdle()
        field(R.string.login_username).assertIsFocused()
        assertEquals("an emptied name is not saved", emptyList<String>(), calls)
    }

    @Test
    fun `leaving the empty new password marks it`() {
        show()
        field(R.string.account_password_new).performClick()
        field(R.string.register_password_repeat).performClick()
        compose.waitForIdle()
        assertEquals(ctx.getString(R.string.register_password_short), error(R.string.account_password_new))
    }

    @Test
    fun `Passwort aendern stays tappable, the focus goes into the new password and the password is not changed`() {
        show()
        button(R.string.account_password_button).assertIsEnabled().performClick()
        compose.waitForIdle()
        field(R.string.account_password_new).assertIsFocused()
        assertEquals(ctx.getString(R.string.register_password_short), error(R.string.account_password_new))
        assertEquals("the password is not changed", emptyList<String>(), calls)
    }
}
