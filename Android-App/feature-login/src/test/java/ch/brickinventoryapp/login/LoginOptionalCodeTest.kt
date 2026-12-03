package ch.brickinventoryapp.login

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import ch.brickinventoryapp.login.ui.screens.LoginActions
import ch.brickinventoryapp.login.ui.screens.LoginScreen
import ch.brickinventoryapp.login.ui.screens.LoginScreenState
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The server asks for the code after any failed sign-in without one, also for an account without a
 * second factor. Such a user mistypes once, sees the code field, and must still sign in with it empty.
 *
 * Counter-check (Robolectric, measured red 01.12.2026): the login button requiring a non-blank code
 * again once the field is shown → red “an empty code field does not block the sign-in” (no call).
 * Counter-check (seen red 02.12.2026): the refusal back as grey supporting text under the code field
 * instead of the announced form message → red “a refused sign-in is announced as an error …”.
 */
@RunWith(RobolectricTestRunner::class)
class LoginOptionalCodeTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val ctx get() = compose.activity

    @Test
    fun `an empty code field does not block the sign-in`() {
        val calls = mutableListOf<Triple<String, String, String?>>()
        compose.setContent {
            BrickInventoryManagerTheme {
                LoginScreen(
                    LoginScreenState(serverUrl = "https://brick.example.org", codeNeeded = true, registrationOpen = false),
                    object : LoginActions {
                        override fun login(username: String, password: String, code: String?) {
                            calls += Triple(username, password, code)
                        }
                    },
                )
            }
        }
        val fields = compose.onAllNodes(hasSetTextAction())
        fields[0].performTextInput("anna")
        fields[1].performTextInput("richtig-richtig-1")
        compose.onNodeWithText(ctx.getString(R.string.login_code_or_password)).assertExists()
        compose.onNode(hasText(ctx.getString(R.string.login_button)) and hasClickAction()).performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf(Triple("anna", "richtig-richtig-1", null)), calls)
    }

    @Test
    fun `a refused sign-in is announced as an error above the button, the code field only hints`() {
        compose.setContent {
            BrickInventoryManagerTheme {
                LoginScreen(
                    LoginScreenState(serverUrl = "https://brick.example.org", codeNeeded = true, registrationOpen = false),
                    object : LoginActions {},
                )
            }
        }
        compose.onNode(hasText(ctx.getString(R.string.login_code_or_password)) and
            SemanticsMatcher.keyIsDefined(SemanticsProperties.LiveRegion), useUnmergedTree = true).assertExists()
        compose.onNodeWithText(ctx.getString(R.string.login_code_only_if_set_up), useUnmergedTree = true).assertExists()
    }
}
