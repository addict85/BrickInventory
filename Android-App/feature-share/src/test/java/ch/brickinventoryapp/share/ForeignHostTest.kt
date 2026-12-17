package ch.brickinventoryapp.share

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.PendingShareLink
import ch.brickinventoryapp.share.ui.ShareLinks
import ch.brickinventoryapp.share.ui.screens.RedeemScreen
import ch.brickinventoryapp.share.ui.viewmodel.RedeemViewModel
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A link chooses its server freely and may arrive over a running account session: a server that is neither the
 * account's nor known from an earlier share is named as a foreign server first, and nothing goes there before the
 * guest's yes, which is remembered for that host.
 *
 * Counter-checks (17.12.2026, not yet run):
 *   A  RedeemScreen without the `false ->` branch → red "a foreign server is named first …" (the send button at once)
 *   B  requestCode() without the hostTrusted check → red "… and nothing goes there before the yes" (open sent)
 *   C  trustHost() not calling shares.trustHost → red "the yes is remembered for the host"
 *   D  the local warning left out of ForeignServer → red "a local foreign server is warned about"
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ForeignHostTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    /** Knows no host until the guest said yes to it. */
    private class ForeignShares(val base: FakeShares) : ShareRepository by base {
        val trusted = mutableListOf<String>()
        var known = false
        override suspend fun hostKnown(host: String) = known || host in trusted
        override suspend fun trustHost(host: String) {
            trusted += host
        }
    }

    private val server = ForeignShares(FakeShares())

    private fun text(id: Int) = compose.activity.getString(id)

    private fun show(host: String): RedeemViewModel {
        val links = ShareLinks()
        val id = links.put(PendingShareLink(host, "t".repeat(43), null))
        val vm = RedeemViewModel(server, links, SavedStateHandle(mapOf("linkId" to id)))
        compose.setContent {
            BrickInventoryManagerTheme {
                val state by vm.state.collectAsStateWithLifecycle()
                RedeemScreen(state, vm::requestCode, vm::confirm, onBack = {}, onTrustHost = vm::trustHost)
            }
        }
        compose.waitForIdle()
        return vm
    }

    @Test
    fun `a foreign server is named first, and nothing goes there before the yes`() {
        val vm = show("fremd.example")
        compose.onNodeWithText(text(R.string.share_foreign_title)).assertExists()
        compose.onNodeWithTag("share-foreign-host").assertExists()
        assertEquals(0, compose.onAllNodesWithTag("share-send-code").fetchSemanticsNodes().size)
        vm.requestCode()
        compose.waitForIdle()
        assertEquals("nothing goes there before the yes", emptyList<String>(), server.base.calls)

        compose.onNodeWithTag("share-trust-host").performScrollTo().performClick()
        compose.onNodeWithTag("share-send-code").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf("open"), server.base.calls)
        assertEquals("the yes is remembered for the host", listOf("fremd.example"), server.trusted)
    }

    @Test
    fun `a local foreign server is warned about`() {
        show("192.168.1.20:3000")
        compose.onNodeWithTag("share-foreign-host").assertExists()
        compose.onNodeWithTag("share-host-local").assertExists()
    }

    @Test
    fun `a known server goes straight to the code step`() {
        server.known = true
        show("brick.example")
        assertTrue(compose.onAllNodesWithTag("share-foreign-host").fetchSemanticsNodes().isEmpty())
        compose.onNodeWithTag("share-send-code").assertExists()
    }
}
