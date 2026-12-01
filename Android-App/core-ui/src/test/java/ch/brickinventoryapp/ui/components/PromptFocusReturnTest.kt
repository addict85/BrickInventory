package ch.brickinventoryapp.ui.components

import android.os.Looper
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * After a question or an add dialog closes, the keyboard focus is back on the button that
 * opened it, not at the top of the page (UX review, finding 33). Both are their own windows;
 * the page keeps its focused control while one is open.
 *
 * Counter-check (measured red here): Prompt clears the page's focus when it closes
 * (`LocalFocusManager.current.clearFocus()` in an onDispose) → red „cancelling a question …“.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class PromptFocusReturnTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun page(dialog: @Composable (close: () -> Unit) -> Unit) {
        val trigger = FocusRequester()
        compose.setContent {
            BrickInventoryManagerTheme {
                var open by remember { mutableStateOf(false) }
                // Another button first: the focus must return to the opener, not to the first control.
                Column {
                    Button(onClick = {}) { Text("Bearbeiten") }
                    Button(onClick = { open = true }, Modifier.focusRequester(trigger).testTag("trigger")) {
                        Text("Öffnen")
                    }
                }
                if (open) dialog { open = false }
            }
        }
        // Keyboard use: the page leaves touch mode (there a button refuses focus), the opener gets
        // the focus and Enter opens the dialog; a touch would end keyboard focus.
        compose.runOnUiThread { compose.activity.findViewById<View>(android.R.id.content).requestFocusFromTouch() }
        compose.runOnIdle { trigger.requestFocus() }
        compose.onNodeWithTag("trigger").assertIsFocused().performKeyInput { pressKey(Key.Enter) }
        compose.waitForIdle()
    }

    private fun closeWith(title: String, button: String) {
        compose.onNodeWithText(title).assertExists()
        compose.onNodeWithText(button).performClick()
        compose.waitForIdle()
        compose.onNodeWithText(title).assertDoesNotExist()
        shadowOf(Looper.getMainLooper()).idle()
        compose.waitForIdle()
    }

    @Test
    fun `cancelling a question puts the focus back on the button that asked it`() {
        page { close -> Prompt(title = "Wirklich?", text = "Text", confirm = "Ja", onConfirm = close, onCancel = close) }
        closeWith("Wirklich?", compose.activity.getString(R.string.common_cancel))
        compose.onNodeWithTag("trigger").assertIsFocused()
    }

    @Test
    fun `confirming an add dialog puts the focus back on the button that opened it`() {
        page { close -> AddDialog(title = "Set erfassen", confirm = "Hinzufügen", onConfirm = close, onCancel = close) {} }
        closeWith("Set erfassen", "Hinzufügen")
        compose.onNodeWithTag("trigger").assertIsFocused()
    }
}
