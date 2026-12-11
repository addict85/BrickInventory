package ch.brickinventoryapp.login

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import ch.brickinventoryapp.login.ui.screens.ForgotPasswordFields
import ch.brickinventoryapp.login.ui.screens.RegisterFields
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The last field of a form sends it on „Done“, and a password mismatch marks the repeat field itself.
 *
 * Counter-checks (Robolectric locally, each measured red once):
 *   register-done-closes-only  the repeat field without keyboardActions → red „Done on the repeat field registers“
 *   mismatch-only-below        faulty = false on the repeat field → red „the mismatch marks the repeat field“
 *   forgot-done-closes-only    formKeyboard(…) without onSend in ForgotPasswordFields → red „Done on the address sends“
 */
@RunWith(RobolectricTestRunner::class)
class FormKeyboardTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun text(id: Int) = compose.activity.getString(id)

    private fun field(label: Int) = compose.onNode(hasSetTextAction() and hasText(text(label)))

    private val registered = mutableListOf<String>()

    private fun showRegister() = compose.setContent {
        BrickInventoryManagerTheme {
            Column {
                RegisterFields(
                    running = false,
                    message = null,
                    error = null,
                    focusMgr = LocalFocusManager.current,
                    namesSideBySide = false,
                    onRegister = { user, _, _, _, _ -> registered += user },
                    onForm = {}
                )
            }
        }
    }

    private fun fill(repeat: String) {
        field(R.string.login_username).performTextInput("brickfan")
        field(R.string.register_email).performTextInput("brickfan@example.org")
        field(R.string.login_password).performTextInput("lang-genug-1234")
        field(R.string.register_password_repeat).performTextInput(repeat)
    }

    @Test
    fun `Done on the repeat field registers`() {
        showRegister()
        fill("lang-genug-1234")
        field(R.string.register_password_repeat).performImeAction()
        compose.waitForIdle()
        assertEquals("Done on the repeat field registers", listOf("brickfan"), registered)
    }

    @Test
    fun `the mismatch marks the repeat field and nothing is sent`() {
        showRegister()
        fill("anders-als-vorher")
        field(R.string.register_password_repeat).performImeAction()
        compose.waitForIdle()
        assertEquals(emptyList<String>(), registered)
        field(R.string.register_password_repeat).assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.Error)) {
            "the mismatch marks the repeat field"
        }
    }

    @Test
    fun `Done on the address sends the forgot-password form`() {
        val sent = mutableListOf<String>()
        compose.setContent {
            BrickInventoryManagerTheme {
                Column { ForgotPasswordFields(running = false, message = null, error = null, sendOn = { sent += it }, onForm = {}) }
            }
        }
        field(R.string.register_email).performTextInput("brickfan@example.org")
        field(R.string.register_email).performImeAction()
        compose.waitForIdle()
        assertEquals("Done on the address sends", listOf("brickfan@example.org"), sent)
    }
}

private fun androidx.compose.ui.test.SemanticsNodeInteraction.assert(matcher: SemanticsMatcher, message: () -> String) {
    val node = fetchSemanticsNode()
    if (!matcher.matches(node)) throw AssertionError(message())
}
