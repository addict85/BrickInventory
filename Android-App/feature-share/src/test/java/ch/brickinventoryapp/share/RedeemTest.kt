package ch.brickinventoryapp.share

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.PendingShareLink
import ch.brickinventoryapp.share.ui.ShareLinks
import ch.brickinventoryapp.share.ui.screens.RedeemScreen
import ch.brickinventoryapp.share.ui.viewmodel.RedeemViewModel
import ch.brickinventoryapp.share.ui.viewmodel.ShareProblem
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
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
 *   D  ShareLinks.take() reading without removing (waiting[id]) → red „after process death the link must be opened
 *      again“ (the second ViewModel still finds the link, problem null)
 *   E  RedeemScreen without the stop for LinkLost → red „the code step shows the lost link …“ (send button stays)
 *   F  the problem back to a plain Text in the error colour → red „a wrong code says so“ (no live region: TalkBack
 *      stays silent); the code field without contentType → red there too („autofill offers the mailed code“)
 *   G  the field without isError → red „a wrong code says so“ (no Error on share-code); the filter back to
 *      isLetterOrDigit → red „nothing is mailed …“ (confirm 1234ab5678)
 *   H  RedeemScreen without OverlayGuard → red „the code entry is protected against overlays“
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class RedeemTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val server = FakeShares()

    private fun text(id: Int) = compose.activity.getString(id)

    private val links = ShareLinks()

    /** The route as the graph saves it: only the id; [linkId] null stands for the id of a link held before. */
    private fun show(linkId: String? = null): RedeemViewModel {
        val id = linkId ?: links.put(PendingShareLink("brick.example", "t".repeat(43), null))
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
    fun `nothing is mailed before the tap, then the typed code is confirmed`() {
        val vm = show()
        assertEquals(emptyList<String>(), server.calls)
        compose.onNodeWithTag("share-send-code").performClick()
        compose.onNodeWithTag("share-code").performTextInput("1234 56ab78")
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
        compose.onNode(
            hasText(text(R.string.share_wrong_code), substring = true) and SemanticsMatcher.keyIsDefined(SemanticsProperties.LiveRegion)
        ).assertExists()
        val field = compose.onNodeWithTag("share-code").fetchSemanticsNode()
        assertEquals("autofill offers the mailed code", ContentType.SmsOtpCode, field.config.firstOrNull { it.value is ContentType }?.value)
        // At the field: the field itself is marked, and the sentence stands once, below it.
        compose.onNodeWithTag("share-code").assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.Error))
        assertEquals(1, compose.onAllNodes(hasText(text(R.string.share_wrong_code), substring = true)).fetchSemanticsNodes().size)
    }

    @Test
    fun `the code entry is protected against overlays`() {
        show()
        compose.onNodeWithTag("share-send-code").performClick()
        compose.waitForIdle()
        assertTrue("touches through a foreign window would get through", compose.activity.window.decorView.filterTouchesWhenObscured)
    }

    @Test
    fun `a foreign certificate stops the step`() {
        server.requestCode = ShareResult.CertificateRejected(pinned = true)
        show()
        compose.onNodeWithTag("share-send-code").performClick()
        compose.onNodeWithText(text(R.string.share_certificate_title)).assertExists()
        compose.onNodeWithTag("share-send-code").assertDoesNotExist()
    }

    @Test
    fun `after process death the link must be opened again`() {
        val id = links.put(PendingShareLink("brick.example", "t".repeat(43), null))
        val first = RedeemViewModel(server, links, SavedStateHandle(mapOf("linkId" to id)))
        assertEquals("brick.example", first.state.value.host)
        // A new process restores the same id, but nothing holds the link any more.
        val restored = RedeemViewModel(server, links, SavedStateHandle(mapOf("linkId" to id)))
        assertEquals(ShareProblem.LinkLost, restored.state.value.problem)
        restored.requestCode()
        assertEquals("nothing is sent without the link", emptyList<String>(), server.calls)
    }

    @Test
    fun `the code step shows the lost link instead of the send button`() {
        show(linkId = "from-before-the-restart")
        compose.onNodeWithText(text(R.string.share_link_lost_title)).assertExists()
        compose.onNodeWithTag("share-send-code").assertDoesNotExist()
    }
}
