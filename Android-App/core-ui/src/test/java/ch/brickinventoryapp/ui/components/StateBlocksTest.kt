package ch.brickinventoryapp.ui.components

import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.LoadingIndicator
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uistate.ErrorAction
import ch.brickinventoryapp.uistate.ErrorClass
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The building blocks every screen shares for its state: loading, error, empty and no hits never look alike,
 * an error offers „try again“, a switch row toggles as one control, the search field clears itself and the
 * outbox bars appear only with something waiting.
 *
 * Counter-checks (each alone; expected red on the named assertion, to be confirmed by the first run):
 *   LoadState with ERROR → `noHits` → red “an error names the failure and offers try again”;
 *   ErrorHint without the `generic` branch → red “the server's generic sentence shrinks to its code”;
 *   ErrorHint showing the sentence for OFFLINE → red “offline needs no technical sentence”;
 *   SwitchRow's toggleable without `enabled` → red “a disabled row does not toggle”;
 *   SearchField's clear button calling onValue(value) → red “the clear button empties the query”;
 *   OutboxBar without `if (count <= 0) return` → red “nothing waits, no bar”.
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  ErrorHint's button always labelled common_retry → red “an error offers its own way out …” (no „Anmelden“)
 *
 * Counter-checks (planned, verify in test phase):
 *   B  the button calling onAgain for every action → red “an error offers its own way out …” (way out not taken)
 *   C  the fallback to onAgain without a provided way out dropped → red “without a way out the button tries again”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class StateBlocksTest {

    @get:Rule
    val compose = createComposeRule()

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    private fun text(id: Int, vararg args: Any): String = context.getString(id, *args)

    @Test
    fun `each load state shows its own block`() {
        var shown by mutableStateOf(LoadingIndicator.LIST)
        var again = 0
        compose.setContent {
            BrickInventoryManagerTheme {
                LoadState(
                    shown,
                    error = "Kaputt",
                    onAgain = { again++ },
                    empty = { Text("Leer") },
                    errorClass = null,
                    errorAction = ErrorAction.RETRY,
                ) {
                    Text("Inhalt")
                }
            }
        }
        compose.onNodeWithText("Inhalt").assertExists()

        compose.runOnIdle { shown = LoadingIndicator.LOADS }
        compose.onNodeWithContentDescription(text(R.string.common_loading)).assertExists()
        compose.onNodeWithText("Inhalt").assertDoesNotExist()

        compose.runOnIdle { shown = LoadingIndicator.ERROR }
        compose.onNodeWithText(text(R.string.common_load_failed)).assertExists()
        compose.onNodeWithText("Kaputt").assertExists()
        compose.onNodeWithText(text(R.string.common_retry)).performClick()
        assertEquals("an error names the failure and offers try again", 1, again)

        compose.runOnIdle { shown = LoadingIndicator.NO_HITS }
        compose.onNodeWithText(text(R.string.common_no_results)).assertExists()

        compose.runOnIdle { shown = LoadingIndicator.EMPTY }
        compose.onNodeWithText("Leer").assertExists()
        compose.onNodeWithText(text(R.string.common_no_results)).assertDoesNotExist()
    }

    @Test
    fun `the server's generic sentence shrinks to its code, its own sentence stays`() {
        val generic = text(R.string.err_server, 503)
        var error by mutableStateOf(generic)
        var kind by mutableStateOf<ErrorClass?>(ErrorClass.SERVER)
        compose.setContent { BrickInventoryManagerTheme { ErrorHint(error, onAgain = {}, kind = kind, action = ErrorAction.RETRY) } }

        compose.onNodeWithText(text(R.string.error_server_title)).assertExists()
        compose.onAllNodesWithText(generic).assertCountEquals(0)
        compose.onNodeWithText(text(R.string.error_code_detail, "503")).assertExists()

        compose.runOnIdle { error = "Wartung bis 14 Uhr" }
        compose.onNodeWithText("Wartung bis 14 Uhr").assertExists()
        compose.onAllNodesWithText(text(R.string.error_code_detail, "503")).assertCountEquals(0)

        compose.runOnIdle { kind = ErrorClass.OFFLINE }
        compose.onNodeWithText(text(R.string.error_offline_title)).assertExists()
        compose.onAllNodesWithText("Wartung bis 14 Uhr").assertCountEquals(0)

        compose.runOnIdle { kind = ErrorClass.LOGIN }
        compose.onNodeWithText(text(R.string.error_login_title)).assertExists()
    }

    @Test
    fun `a switch row toggles as one control, a disabled one does not`() {
        var wifi by mutableStateOf(false)
        var box = false
        compose.setContent {
            BrickInventoryManagerTheme {
                Column {
                    ToggleRow("WLAN", wifi, { wifi = it }, hint = "Nur im WLAN laden")
                    BoxRow("Gesperrt", on = false, toggleOn = { box = it }, enabled = false)
                }
            }
        }
        compose.onNodeWithText("WLAN").performClick()
        assertTrue(wifi)
        compose.onNodeWithText("WLAN").assertIsOn()
        compose.onNodeWithText("Gesperrt").assertIsNotEnabled().performClick()
        assertFalse("a disabled row does not toggle", box)
    }

    @Test
    fun `the clear button appears with a query and empties it`() {
        var query by mutableStateOf("")
        compose.setContent { BrickInventoryManagerTheme { SearchField(query, { query = it }, "Suchen") } }
        val clear = text(R.string.cd_search_clear)
        compose.onAllNodesWithContentDescription(clear).assertCountEquals(0)

        compose.onNode(hasSetTextAction()).performTextInput("6020")
        assertEquals("6020", query)
        compose.onAllNodesWithContentDescription(clear).onFirst().performClick()
        assertEquals("the clear button empties the query", "", query)
    }

    @Test
    fun `the outbox bars appear only with something waiting and open the list`() {
        var opened = 0
        compose.setContent {
            BrickInventoryManagerTheme {
                Column {
                    OutboxBar(0, onShow = { opened++ })
                    HeldBar(2, onShow = { opened++ })
                }
            }
        }
        val waiting = context.resources.getQuantityString(R.plurals.offline_wait, 0, 0)
        compose.onAllNodesWithText(waiting).assertCountEquals(0)
        compose.onNodeWithText(context.resources.getQuantityString(R.plurals.offline_held, 2, 2)).performClick()
        assertEquals("the held bar opens the list", 1, opened)
    }

    @Test
    fun `an error offers its own way out and leaves the retry alone`() {
        var action by mutableStateOf(ErrorAction.LOGIN)
        val taken = mutableListOf<ErrorAction>()
        var again = 0
        compose.setContent {
            BrickInventoryManagerTheme {
                CompositionLocalProvider(LocalErrorWayOut provides { taken += it }) {
                    ErrorHint(null, onAgain = { again++ }, kind = ErrorClass.LOGIN, action = action)
                }
            }
        }
        compose.onNodeWithText(text(R.string.login_button)).performClick()
        compose.onAllNodesWithText(text(R.string.common_retry)).assertCountEquals(0)

        compose.runOnIdle { action = ErrorAction.SETTINGS }
        compose.onNodeWithText(text(R.string.error_action_settings)).performClick()

        compose.runOnIdle { action = ErrorAction.RETRY }
        compose.onNodeWithText(text(R.string.common_retry)).performClick()
        assertEquals(listOf(ErrorAction.LOGIN, ErrorAction.SETTINGS), taken)
        assertEquals("only the retry tries again", 1, again)
    }

    @Test
    fun `without a way out the button tries again`() {
        var again = 0
        compose.setContent {
            BrickInventoryManagerTheme { ErrorHint(null, onAgain = { again++ }, kind = ErrorClass.LOGIN, action = ErrorAction.LOGIN) }
        }
        compose.onNodeWithText(text(R.string.login_button)).performClick()
        assertEquals(1, again)
    }
}
