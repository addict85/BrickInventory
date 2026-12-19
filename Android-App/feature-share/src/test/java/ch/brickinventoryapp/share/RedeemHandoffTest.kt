package ch.brickinventoryapp.share

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.share.ui.PendingShareLink
import ch.brickinventoryapp.share.ui.ShareLinks
import ch.brickinventoryapp.share.ui.screens.RedeemScreen
import ch.brickinventoryapp.share.ui.viewmodel.RedeemViewModel
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A link from the guest page carries a handoff, not the token: the first tap exchanges it once, and code request
 * and confirmation then use the token the server gave back. An expired handoff shows a problem and sends nothing.
 *
 * Counter-checks (18.12.2026, not yet run):
 *   A  requestCode() passing link.token instead of the redeemed one → red „the handoff is exchanged once …“
 *      (the code request names the handoff)
 *   B  requestCode() redeeming on every tap (`token` not remembered) → red there too (two redemptions)
 *   C  requestCode() going on to the code request after a failed redemption → red „an expired handoff …“
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class RedeemHandoffTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private class HandoffShares(val base: FakeShares) : ShareRepository by base {
        var answer: ShareResult<String> = ShareResult.Ok(TOKEN)
        val tokens = mutableListOf<String>()
        override suspend fun hostKnown(host: String) = true
        override suspend fun redeemHandoff(host: String, fingerprint: String?, handoff: String): ShareResult<String> =
            answer.also { base.calls += "redeem $handoff" }
        override suspend fun requestCode(host: String, fingerprint: String?, token: String): ShareResult<Unit> {
            tokens += token
            return base.requestCode(host, fingerprint, token)
        }
        override suspend fun confirm(host: String, fingerprint: String?, token: String, code: String) =
            base.confirm(host, fingerprint, token, code).also { tokens += token }
    }

    private val server = HandoffShares(FakeShares())

    private fun show(): RedeemViewModel {
        val links = ShareLinks()
        val id = links.put(PendingShareLink("brick.example", HANDOFF, null, handoff = true))
        val vm = RedeemViewModel(server, links, SavedStateHandle(mapOf("linkId" to id)))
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
    fun `the handoff is exchanged once, the token does the rest`() {
        val vm = show()
        vm.requestCode()
        compose.waitForIdle()
        vm.requestCode()
        compose.waitForIdle()
        vm.confirm("12345678")
        compose.waitForIdle()
        assertEquals(listOf("redeem $HANDOFF", "open", "open", "confirm 12345678"), server.base.calls)
        assertEquals(listOf(TOKEN, TOKEN, TOKEN), server.tokens)
    }

    @Test
    fun `an expired handoff shows a problem and sends nothing else`() {
        server.answer = ShareResult.Ended(expired = true)
        val vm = show()
        vm.requestCode()
        compose.waitForIdle()
        assertEquals(listOf("redeem $HANDOFF"), server.base.calls)
        assertNotNull(vm.state.value.problem)
    }

    private companion object {
        val HANDOFF = "h".repeat(120)
        val TOKEN = "T".repeat(43)
    }
}
