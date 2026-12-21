package ch.brickinventoryapp.ui.components

import androidx.activity.ComponentActivity
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The password field on a secure text field still behaves like the String field before: typing reaches the caller,
 * a value cleared by the caller empties the field, the eye reveals it, and the IME action runs the caller's action.
 *
 * Counter-checks (B measured red on 21.12.2026). The secure field's semantics carry the
 * plaintext under the Password flag; obfuscation is drawn, not announced, so it is not asserted here:
 *   A  MirroredText() without its LaunchedEffect(value) → red “a value cleared by the caller empties the field”
 *   B  the eye never toggles `visible` → red “typing reaches …” (no “hide” description after the click)
 *   C  handler() always performDefault() → red “the IME action runs the caller's action”
 *   D  OutlinedTextField with VisualTransformation.None instead of the secure field → red “typing reaches …”
 *      (no password semantics, the text in plain sight)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class PasswordFieldTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private var password by mutableStateOf("")
    private var done = 0

    private fun show() = compose.setContent {
        BrickInventoryManagerTheme {
            PasswordField(password, { password = it }, "Passwort", keyboardActions = KeyboardActions(onDone = { done++ }))
        }
    }

    private fun field() = compose.onNode(hasSetTextAction())

    private fun shown(): String = field().fetchSemanticsNode().config[SemanticsProperties.EditableText].text

    @Test
    fun `typing reaches the caller, obfuscated until the eye reveals it`() {
        show()
        field().performTextInput("geheim-123")
        compose.waitForIdle()

        assertEquals("geheim-123", password)
        field().assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.Password))
        compose.onNodeWithContentDescription(compose.activity.getString(R.string.cd_password_show)).performClick()
        compose.waitForIdle()
        assertEquals("the eye reveals the password", "geheim-123", shown())
        compose.onNodeWithContentDescription(compose.activity.getString(R.string.cd_password_hide)).assertExists()
    }

    @Test
    fun `a value cleared by the caller empties the field`() {
        show()
        field().performTextInput("falsch")
        compose.waitForIdle()

        password = ""
        compose.waitForIdle()
        field().performTextInput("neu")
        compose.waitForIdle()

        assertEquals("the field started over instead of appending to the old text", "neu", password)
    }

    @Test
    fun `the IME action runs the caller's action`() {
        show()
        field().performImeAction()
        compose.waitForIdle()
        assertEquals(1, done)
    }
}
