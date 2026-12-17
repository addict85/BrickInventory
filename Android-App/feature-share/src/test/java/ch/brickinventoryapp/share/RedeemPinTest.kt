package ch.brickinventoryapp.share

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.model.trust.Transcript
import ch.brickinventoryapp.model.trust.fingerprintReadable
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.PendingShareLink
import ch.brickinventoryapp.share.ui.ShareLinks
import ch.brickinventoryapp.share.ui.screens.RedeemScreen
import ch.brickinventoryapp.share.ui.viewmodel.RedeemUiState
import ch.brickinventoryapp.share.ui.viewmodel.RedeemViewModel
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.Base64

/**
 * A link that names its server's own root: the code step asks for the root's check code first and offers to send
 * the code only once it fits. The repository itself refuses any request before (ShareRepositoryTest).
 *
 * Counter-checks: RedeemScreen without the PinStep branch → red “nothing to send before the check code” (seen red;
 * the send button stands at once); RedeemUiState.local always false → red “the server stands on its own line …”
 * (no warning for 192.168.1.20); the host line removed → red there too.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class RedeemPinTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val fp = Base64.getEncoder().encodeToString(ByteArray(32) { it.toByte() })

    /** The fake server; the root counts once typed in, as in ShareRepositoryImpl. */
    private class PinShares(val base: FakeShares) : ShareRepository by base {
        var typed = false
        override suspend fun pinPending(host: String, fingerprint: String?) = fingerprint != null && !typed
        override fun typePin(host: String, fingerprint: String, input: String) =
            Transcript.confirmed(input, fingerprint).also { if (it) typed = true }
    }

    private val server = PinShares(FakeShares())

    private fun text(id: Int) = compose.activity.getString(id)

    @Test
    fun `nothing to send before the check code`() {
        val links = ShareLinks()
        val id = links.put(PendingShareLink("brick.example", "t".repeat(43), fp))
        val vm = RedeemViewModel(server, links, SavedStateHandle(mapOf("linkId" to id)))
        compose.setContent {
            BrickInventoryManagerTheme {
                val state by vm.state.collectAsStateWithLifecycle()
                RedeemScreen(state, vm::requestCode, vm::confirm, onBack = {}, onTypePin = vm::typePin)
            }
        }
        compose.waitForIdle()
        assertEquals("nothing to send before the check code", 0, compose.onAllNodesWithTag("share-send-code").fetchSemanticsNodes().size)

        compose.onNodeWithTag("share-pin").performTextInput("0".repeat(32))
        compose.onNodeWithText(text(R.string.share_pin_check)).performScrollTo().performClick()
        compose.onNodeWithText(text(R.string.cert_input_wrong)).assertExists()
        assertEquals(0, compose.onAllNodesWithTag("share-send-code").fetchSemanticsNodes().size)

        compose.onNodeWithTag("share-pin").performTextReplacement(fingerprintReadable(fp).replace(":", "").takeLast(32))
        compose.onNodeWithText(text(R.string.share_pin_check)).performScrollTo().performClick()
        compose.onNodeWithTag("share-send-code").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf("open"), server.base.calls)
    }

    @Test
    fun `the server stands on its own line, a local one with a warning`() {
        var host by mutableStateOf("192.168.1.20:3000")
        compose.setContent {
            BrickInventoryManagerTheme { RedeemScreen(RedeemUiState(host), onRequestCode = {}, onConfirm = {}, onBack = {}) }
        }
        compose.onNodeWithText(compose.activity.getString(R.string.share_redeem_server, host)).assertExists()
        compose.onNodeWithTag("share-host-local").assertExists()

        host = "brick.example"
        compose.waitForIdle()
        compose.onNodeWithText(compose.activity.getString(R.string.share_redeem_server, host)).assertExists()
        assertEquals("a public name needs no warning", 0, compose.onAllNodesWithTag("share-host-local").fetchSemanticsNodes().size)
    }
}
