package ch.brickinventoryapp.login

import android.content.Context
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.login.ui.LoginForm
import ch.brickinventoryapp.login.ui.screens.LoginActions
import ch.brickinventoryapp.login.ui.screens.LoginScreen
import ch.brickinventoryapp.login.ui.screens.LoginScreenState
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
 * The sign-in form checks its required fields as they are left and on sending: leaving the empty name marks it,
 * sending with both empty puts the focus into the name and its error is in the semantics TalkBack reads there.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   B  FormChecks.submit() without requestFocus → red “sending moves the focus into the first missing field”
 *
 * Counter-checks (planned, verify in test phase):
 *   A  RequiredField.focusChanged without `left = true` → red “leaving the empty name marks it”
 *   C  checked() without its error() semantics and the M3 default removed → red “… its error is read there”
 *   D  logIn calling login() without submit() → red “nothing is sent while a field is missing”
 *   E  register's send without submit() → red “register sends nothing …”; the button locked again
 *      (active = complete) → red “register … the button stays tappable”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class LoginFormChecksTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val sent = mutableListOf<String>()

    private fun show(form: LoginForm = LoginForm.LOGIN) = compose.setContent {
        BrickInventoryManagerTheme {
            LoginScreen(
                LoginScreenState(serverUrl = "https://brick.example.org", form = form, registrationOpen = true),
                object : LoginActions {
                    override fun login(username: String, password: String, code: String?) {
                        sent += username
                    }

                    override fun register(username: String, email: String, firstName: String, lastName: String, password: String) {
                        sent += username
                    }
                },
            )
        }
    }

    private fun field(label: Int): SemanticsNodeInteraction = compose.onNode(hasSetTextAction() and hasText(ctx.getString(label)))

    private fun error(label: Int): String? = field(label).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Error)

    @Test
    fun `leaving the empty name marks it, an untouched field does not scold`() {
        show()
        assertNull("untouched", error(R.string.login_username_or_email))
        field(R.string.login_username_or_email).performClick()
        field(R.string.login_password).performClick()
        compose.waitForIdle()
        assertNotNull("leaving the empty name marks it", error(R.string.login_username_or_email))
        assertNull("the password was not left yet", error(R.string.login_password))
    }

    @Test
    fun `sending moves the focus into the first missing field and its error is read there`() {
        show()
        field(R.string.login_password).performTextInput("geheim")
        compose.onNode(hasText(ctx.getString(R.string.login_button)) and hasClickAction()).performClick()
        compose.waitForIdle()
        field(R.string.login_username_or_email).assertIsFocused()
        assertNotNull("the error is in the semantics", error(R.string.login_username_or_email))
        assertEquals("nothing is sent while a field is missing", emptyList<String>(), sent)
    }

    @Test
    fun `register sends nothing while a field is missing, the button stays tappable and the focus goes there`() {
        show(LoginForm.REGISTER)
        field(R.string.login_username).performTextInput("brickfan")
        compose.onNode(hasText(ctx.getString(R.string.register_button)) and hasClickAction()).assertIsEnabled().performClick()
        compose.waitForIdle()
        field(R.string.register_email).assertIsFocused()
        assertNotNull("the e-mail's error is in the semantics", error(R.string.register_email))
        assertNull("the filled name shows none", error(R.string.login_username))
        assertEquals(emptyList<String>(), sent)
    }
}
