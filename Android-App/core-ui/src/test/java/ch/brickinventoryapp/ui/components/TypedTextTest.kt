package ch.brickinventoryapp.ui.components

import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import ch.brickinventoryapp.ui.testing.createComposeRule
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * A search field whose state comes back late: fast typing keeps every letter, and a value from elsewhere still shows.
 *
 * Counter-checks (seen red):
 *   A  the field as `remember(outside) { mutableStateOf(outside) }`, as the screens had it → red “letters typed while
 *      an older state arrives stay” (“ab” becomes “a”, the third letter then makes “ac”)
 *   B  arrived() ignores everything while something is under way → red “a value from elsewhere replaces …”
 *   C  settled() not called → red “a scan of the same text as once typed still shows”
 */
@RunWith(RobolectricTestRunner::class)
class TypedTextTest {

    @get:Rule
    val compose = createComposeRule()

    private var state by mutableStateOf("")
    private val sent = mutableListOf<String>()

    private fun show() = compose.setContent {
        val typed = rememberTypedText(state)
        var text by typed
        OutlinedTextField(text, {
            text = it
            sent += it
        }, label = { Text("Search") })
    }

    private val field get() = compose.onNode(hasSetTextAction())

    private fun shows(text: String) {
        compose.waitForIdle()
        field.assertTextEquals("Search", text)
    }

    private fun arrives(value: String) {
        compose.runOnIdle { state = value }
        compose.waitForIdle()
    }

    @Test
    fun `letters typed while an older state arrives stay`() {
        show()
        field.performTextInput("a")
        field.performTextInput("b")
        arrives("a")
        shows("ab")
        field.performTextInput("c")
        arrives("ab")
        arrives("abc")
        shows("abc")
        assertEquals(listOf("a", "ab", "abc"), sent)
    }

    @Test
    fun `a value from elsewhere replaces what was typed`() {
        show()
        field.performTextInput("a")
        arrives("75192-1")
        shows("75192-1")
        arrives("")
        shows("")
    }

    @Test
    fun `a scan of the same text as once typed still shows`() {
        show()
        // Typed and cleared so fast that the state never left "".
        field.performTextInput("7")
        field.performTextInput("5")
        field.performTextClearance()
        shows("")
        compose.mainClock.advanceTimeBy(2_000)
        arrives("75")
        shows("75")
    }
}
