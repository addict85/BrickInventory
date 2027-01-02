package ch.brickinventoryapp.collection

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import ch.brickinventoryapp.collection.ui.CheckPhase
import ch.brickinventoryapp.collection.ui.CheckStep
import ch.brickinventoryapp.collection.ui.EntryUiState
import ch.brickinventoryapp.collection.ui.dialogs.SetCheckDialog
import ch.brickinventoryapp.collection.ui.viewmodel.EntryActions
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.lang.reflect.Proxy

/**
 * The check between scan and entry names the step it is on for the set at hand and offers only leaving:
 * cancelling while it looks up, going on in the background once the server creates the set;
 * without a check nothing stands there.
 *
 * Counter-checks (15.12.2026, each alone, then reverted):
 *   A  the cancel button with onClick = {} → red „each step names the set …“ (cancelCheck not called)
 *   B  CheckPhase.STOCK showing the barcode sentence → red: the same test
 *   D  the button always with common_cancel → red „once the server creates the set …“
 *   C  SetCheckDialog without `?: return` for a missing check (check!!) → red „without a check …“ (crash)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SetCheckDialogTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val calls = mutableListOf<String>()

    private val actions = Proxy.newProxyInstance(
        EntryActions::class.java.classLoader,
        arrayOf(EntryActions::class.java)
    ) { proxy, m, args ->
        when (m.name) {
            "equals" -> proxy === args?.get(0)
            "hashCode" -> 0
            else -> {
                calls += m.name
                null
            }
        }
    } as EntryActions

    @Test
    fun `each step names the set it checks, and cancelling stops the check`() {
        var state by mutableStateOf(EntryUiState(check = CheckStep("75192", CheckPhase.BARCODE)))
        compose.setContent { BrickInventoryManagerTheme { SetCheckDialog(state, actions) } }
        for ((phase, sentence) in listOf(
            CheckPhase.BARCODE to R.string.check_barcode,
            CheckPhase.STOCK to R.string.check_stock,
            CheckPhase.CREATE_MASTER_DATA to R.string.check_create_master_data,
            CheckPhase.CREATE_IMAGE to R.string.check_create_image,
            CheckPhase.CREATE_COMPLETION to R.string.check_create_completion,
        )) {
            state = EntryUiState(check = CheckStep("75192", phase))
            compose.onNodeWithText(compose.activity.getString(sentence, "75192")).assertExists()
        }
        compose.onNodeWithText(compose.activity.getString(R.string.common_cancel)).performClick()
        assertEquals(listOf("cancelCheck"), calls)
    }

    @Test
    fun `once the server creates the set the button no longer promises to cancel`() {
        val creating = EntryUiState(check = CheckStep("75192", CheckPhase.CREATE_IMAGE, writing = true))
        compose.setContent { BrickInventoryManagerTheme { SetCheckDialog(creating, actions) } }
        compose.onNodeWithText(compose.activity.getString(R.string.common_cancel)).assertDoesNotExist()
        compose.onNodeWithText(compose.activity.getString(R.string.check_background)).performClick()
        assertEquals(listOf("cancelCheck"), calls)
    }

    @Test
    fun `without a check nothing stands there`() {
        compose.setContent { BrickInventoryManagerTheme { SetCheckDialog(EntryUiState(), actions) } }
        compose.onNodeWithText(compose.activity.getString(R.string.check_title)).assertDoesNotExist()
    }
}
