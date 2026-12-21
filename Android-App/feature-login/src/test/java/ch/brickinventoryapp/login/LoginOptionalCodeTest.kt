package ch.brickinventoryapp.login

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.text.AnnotatedString
import ch.brickinventoryapp.login.ui.RefusedField
import ch.brickinventoryapp.login.ui.screens.LoginActions
import ch.brickinventoryapp.login.ui.screens.LoginScreen
import ch.brickinventoryapp.login.ui.screens.LoginScreenState
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uistate.Operation
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The server refuses a wrong password, an unknown name and a missing second factor alike. So the
 * screen says only that something was wrong and keeps the code field behind „Ich habe einen Code“;
 * once open it stays open, an empty code does not block, a new name closes it again (as the web, a58ba8ce).
 *
 * Counter-checks (seen red 07.12.2026):
 *   - the code field shown as soon as the server refused (the former behaviour) → red “after a refusal
 *     the code field waits …” (field present before the tap)
 *   - a new name no longer resetting the open field → red “another name closes the code field …”
 *   - PasskeyButton deciding by `state.codeNeeded` again → red “the passkey stands in for the code only …”
 *   - the fields copying the drawn input again (`onInput(input.copy(…))`) → red “name and password filled in one
 *     frame …” (the password wiped the name; the profile generator and password managers fill like this)
 */
@RunWith(RobolectricTestRunner::class)
class LoginOptionalCodeTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val ctx get() = compose.activity
    private val calls = mutableListOf<Triple<String, String, String?>>()
    private var forgotten = 0
    private var state by mutableStateOf(refused())

    private fun refused(passkey: Boolean = false) = LoginScreenState(
        serverUrl = "https://brick.example.org",
        codeNeeded = true,
        registrationOpen = false,
        login = Operation.Failed(Message.Resource(R.string.login_refused)),
        passkeyInsteadOfCode = passkey
    )

    private fun show(offersPasskey: Boolean = false) = compose.setContent {
        BrickInventoryManagerTheme {
            LoginScreen(
                state,
                object : LoginActions {
                    override fun login(username: String, password: String, code: String?) {
                        calls += Triple(username, password, code)
                    }
                    override fun forgetCode() { forgotten++ }
                    override val offersPasskey get() = offersPasskey
                }
            )
        }
    }

    private fun codeField() = compose.onNode(hasSetTextAction() and hasText(ctx.getString(R.string.login_code)))
    private fun haveCode() = compose.onNode(hasText(ctx.getString(R.string.login_have_code)) and hasClickAction())

    private fun typeCredentials() {
        val fields = compose.onAllNodes(hasSetTextAction())
        fields[0].performTextInput("anna")
        fields[1].performTextInput("richtig-richtig-1")
    }

    private fun signIn() {
        compose.onNode(hasText(ctx.getString(R.string.login_button)) and hasClickAction()).performScrollTo().performClick()
        compose.waitForIdle()
    }

    /**
     * Counter-checks: the name field's isError back to `nameMissing` alone → red “name”; the marks without the
     * check on a standing failure → red “cleared”.
     */
    @Test
    fun `a refused password marks name and password, only while the failure stands`() {
        state = refused().copy(codeNeeded = false, refused = RefusedField.CREDENTIALS)
        show()
        val error = SemanticsMatcher.keyIsDefined(SemanticsProperties.Error)
        val fields = compose.onAllNodes(hasSetTextAction())
        fields[0].assert(error, { "name" })
        fields[1].assert(error, { "password" })
        state = state.copy(login = Operation.Running)
        compose.waitForIdle()
        compose.onAllNodes(hasSetTextAction() and error).assertCountEquals(0)
    }

    @Test
    fun `after a refusal the code field waits behind I have a code, then takes the focus`() {
        show()
        compose.onNodeWithText(ctx.getString(R.string.login_refused), useUnmergedTree = true).assertExists()
        codeField().assertDoesNotExist()
        haveCode().performScrollTo().performClick()
        compose.waitForIdle()
        codeField().assertIsFocused()
        compose.onNodeWithText(ctx.getString(R.string.login_code_hint), useUnmergedTree = true).assertExists()
        haveCode().assertDoesNotExist()
    }

    @Test
    fun `an open code field stays open, empty it does not block, filled it goes along`() {
        show()
        typeCredentials()
        haveCode().performScrollTo().performClick()
        signIn()
        // A second refusal (the field was open) leaves it open.
        state = refused()
        compose.waitForIdle()
        codeField().performTextInput("123456")
        signIn()
        assertEquals(listOf(Triple("anna", "richtig-richtig-1", null), Triple("anna", "richtig-richtig-1", "123456")), calls)
    }

    @Test
    fun `name and password filled in one frame both go along`() {
        show()
        compose.waitForIdle()
        val fields = compose.onAllNodes(hasSetTextAction())
        val name = fields[0].fetchSemanticsNode().config[SemanticsActions.SetText].action
        val password = fields[1].fetchSemanticsNode().config[SemanticsActions.SetText].action
        compose.runOnUiThread {
            val _ = name?.invoke(AnnotatedString("anna"))
            password?.invoke(AnnotatedString("richtig-richtig-1"))
        }
        signIn()
        assertEquals(listOf(Triple("anna", "richtig-richtig-1", null)), calls)
    }

    @Test
    fun `without opening the field no code goes along`() {
        show()
        typeCredentials()
        signIn()
        assertEquals(listOf(Triple("anna", "richtig-richtig-1", null)), calls)
    }

    @Test
    fun `another name closes the code field, the server asks unknown names too`() {
        show()
        typeCredentials()
        haveCode().performScrollTo().performClick()
        codeField().performTextInput("123456")
        val before = forgotten
        compose.onAllNodes(hasSetTextAction())[0].performTextReplacement("anne")
        compose.waitForIdle()
        codeField().assertDoesNotExist()
        assertEquals(before + 1, forgotten)
    }

    @Test
    fun `the passkey stands in for the code only once the code field is open`() {
        state = refused(passkey = true)
        show(offersPasskey = true)
        compose.onNodeWithText(ctx.getString(R.string.login_passkey)).assertExists()
        compose.onNodeWithText(ctx.getString(R.string.login_passkey_instead_of_code)).assertDoesNotExist()
        haveCode().performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText(ctx.getString(R.string.login_passkey_instead_of_code)).assertExists()
        compose.onNodeWithText(ctx.getString(R.string.login_passkey)).assertDoesNotExist()
    }
}
