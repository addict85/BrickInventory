package ch.brickinventoryapp.ui.components

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * After a question closes, the keyboard focus is back on the button that opened it: otherwise a
 * keyboard or switch user starts again at the top of the page (UX review, finding 33).
 *
 * Counter-check (measured red here): Prompt without [ReturnFocus] → red „cancelling …“.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class PromptFocusReturnTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun `cancelling a question puts the focus back on the button that asked it`() {
        val trigger = FocusRequester()
        compose.setContent {
            BrickInventoryManagerTheme {
                var asks by remember { mutableStateOf(false) }
                // Another button first: the focus must return to the opener, not to the page's first control.
                Column {
                    Button(onClick = {}) { Text("Bearbeiten") }
                    Button(onClick = { asks = true }, Modifier.focusRequester(trigger).testTag("trigger")) { Text("Löschen") }
                }
                if (asks) Prompt(title = "Wirklich?", text = "Text", confirm = "Ja", onConfirm = { asks = false },
                    onCancel = { asks = false })
            }
        }
        compose.runOnIdle { trigger.requestFocus() }
        compose.onNodeWithTag("trigger").assertIsFocused().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Wirklich?").assertExists()
        compose.onNodeWithText(compose.activity.getString(R.string.common_cancel)).performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Wirklich?").assertDoesNotExist()
        compose.onNodeWithTag("trigger").assertIsFocused()
    }
}
