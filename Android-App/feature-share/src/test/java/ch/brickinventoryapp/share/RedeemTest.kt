package ch.brickinventoryapp.share

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.screens.RedeemScreen
import ch.brickinventoryapp.share.ui.viewmodel.RedeemViewModel
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The code step of a share link: nothing is mailed before the tap, the typed code goes to confirm, a wrong code
 * says so, and a share that ended or a foreign certificate stops the step.
 *
 * Counter-checks (each alone, then reverted):
 *   A  RedeemViewModel requesting the code in init → red „nothing is mailed before the tap“
 *   B  RedeemViewModel.confirm() ignoring CodeInvalid (no problem set) → red „a wrong code says so“
 *   C  RedeemScreen without the stop for a certificate → red „a foreign certificate stops …“ (the send button stays)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class RedeemTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val server = FakeShares()

    private fun text(id: Int) = compose.activity.getString(id)

    private fun show(): RedeemViewModel {
        val vm = RedeemViewModel(server, SavedStateHandle(mapOf("host" to "brick.example", "token" to "t".repeat(43), "fp" to null)))
        compose.setContent {
            BrickInventoryManagerTheme {
                val state by vm.state.collectAsStateWithLifecycle()
                RedeemScreen(state, vm::requestCode, vm::confirm, onBack = {})
            }
        }
        compose.waitForIdle()
        return vm
    }

    @Test
    fun `nothing is mailed before the tap, then the typed code is confirmed`() {
        val vm = show()
        assertEquals(emptyList<String>(), server.calls)
        compose.onNodeWithTag("share-send-code").performClick()
        compose.onNodeWithTag("share-code").performTextInput("1234 5678")
        compose.onNodeWithText(text(R.string.share_confirm)).performClick()
        compose.waitForIdle()
        assertEquals(listOf("open", "confirm 12345678"), server.calls)
        assertEquals("s1", vm.state.value.confirmed)
    }

    @Test
    fun `a wrong code says so`() {
        server.confirm = ShareResult.CodeInvalid
        show()
        compose.onNodeWithTag("share-send-code").performClick()
        compose.onNodeWithTag("share-code").performTextInput("11111111")
        compose.onNodeWithText(text(R.string.share_confirm)).performClick()
        compose.onNodeWithText(text(R.string.share_wrong_code), substring = true).assertExists()
    }

    @Test
    fun `a foreign certificate stops the step`() {
        server.requestCode = ShareResult.CertificateRejected(pinned = true)
        show()
        compose.onNodeWithTag("share-send-code").performClick()
        compose.onNodeWithText(text(R.string.share_certificate_title)).assertExists()
        compose.onNodeWithTag("share-send-code").assertDoesNotExist()
    }
}
