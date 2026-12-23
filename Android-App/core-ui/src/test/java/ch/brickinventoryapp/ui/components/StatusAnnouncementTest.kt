package ch.brickinventoryapp.ui.components

import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uistate.ErrorAction
import ch.brickinventoryapp.uistate.ErrorClass
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A change of state is announced without the person moving the focus: offline, what waits, „all sent“ and an
 * error each sit in a live region, so TalkBack reads them when they appear or change.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   D  ErrorHint without its liveRegion → red “an error is announced”
 *
 * Counter-checks (planned, verify in test phase):
 *   A  NoticeBanner without announce() → red “offline …” and “waiting …”
 *   B  OutboxBar without the sent banner → red “all sent is announced”
 *   C  the sent banner never ending (no delay/reset) → red “all sent goes again”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class StatusAnnouncementTest {

    @get:Rule
    val compose = createComposeRule()

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    /** The live region the node showing [text] sits in, its own or an ancestor's. */
    private fun liveRegion(text: String, substring: Boolean = false): LiveRegionMode? {
        var n: SemanticsNode? = compose.onAllNodes(hasText(text, substring = substring), useUnmergedTree = true)
            .fetchSemanticsNodes().first()
        while (n != null) {
            n.config.getOrNull(SemanticsProperties.LiveRegion)?.let { return it }
            n = n.parent
        }
        return null
    }

    @Test
    fun `offline and waiting changes are announced`() {
        compose.setContent {
            BrickInventoryManagerTheme {
                Column {
                    OfflineHint(state = 0L)
                    OutboxBar(count = 2, onShow = {})
                }
            }
        }
        assertEquals("offline", LiveRegionMode.Polite, liveRegion(context.getString(R.string.offline_state, ""), substring = true))
        val waiting = context.resources.getQuantityString(R.plurals.offline_wait, 2, 2)
        assertEquals("waiting", LiveRegionMode.Polite, liveRegion(waiting))
    }

    @Test
    fun `all sent is announced when the outbox empties, and goes again`() {
        var count by mutableIntStateOf(1)
        compose.setContent { BrickInventoryManagerTheme { OutboxBar(count = count, onShow = {}) } }
        compose.mainClock.autoAdvance = false
        count = 0
        // A write from the test thread reaches the composition once the snapshot is applied; the clock stays put.
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(100)
        val sent = context.getString(R.string.outbox_sent)
        assertEquals("all sent is announced", LiveRegionMode.Polite, liveRegion(sent))
        compose.mainClock.advanceTimeBy(SENT_SHOWN_MS + 100)
        compose.onAllNodesWithText(sent).assertCountEquals(0)
    }

    @Test
    fun `an error is announced`() {
        compose.setContent {
            BrickInventoryManagerTheme {
                ErrorHint("Server antwortet nicht", onAgain = {}, kind = ErrorClass.UNKNOWN, action = ErrorAction.RETRY)
            }
        }
        assertEquals("an error is announced", LiveRegionMode.Polite, liveRegion("Server antwortet nicht", substring = true))
    }
}
