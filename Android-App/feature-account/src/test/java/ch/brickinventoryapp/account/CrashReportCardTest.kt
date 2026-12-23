package ch.brickinventoryapp.account

import androidx.activity.ComponentActivity
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import ch.brickinventoryapp.account.ui.screens.CrashReportCard
import ch.brickinventoryapp.account.ui.viewmodel.CrashReportViewModel
import ch.brickinventoryapp.model.util.CrashReports
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * „Letzter Absturz“ appears in the settings only while a report is kept, and goes once it is deleted; the file goes
 * only when the undo message ends, „Rückgängig“ brings the card back.
 *
 * Counter-checks (seen red): CrashReportCard without its `?: return` (shown with an empty report)
 *   → red “without a report there is no entry”; CrashReportViewModel.delete() without `changed.request()`
 *   → red “deleted, the entry is gone”.
 * Counter-checks (measured 22.12.2026, each alone):
 *   B  latest without the removal filter → red “a kept report shows …” (card stays while marked)
 *
 * Counter-checks (planned, verify in test phase):
 *   A  delete() deletes the file right away → red “undo brings the report back …” (file gone)
 */
@RunWith(RobolectricTestRunner::class)
class CrashReportCardTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private class Kept(var text: String?) : CrashReports {
        override fun latest(): String? = text
        override fun delete() { text = null }
    }

    /** As the settings route: the ViewModel reads the report, the card only shows it. */
    private fun show(reports: CrashReports): CrashReportViewModel {
        val vm = CrashReportViewModel(reports, Dispatchers.Unconfined)
        compose.setContent {
            BrickInventoryManagerTheme {
                val report by vm.latest.collectAsState()
                CrashReportCard(report, vm::delete)
            }
        }
        compose.waitForIdle()
        return vm
    }

    private fun shows(id: Int) = compose.onAllNodesWithText(compose.activity.getString(id)).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `without a report there is no entry`() {
        show(CrashReports.None)
        assertFalse("without a report there is no entry", shows(R.string.crash_report_title))
    }

    @Test
    fun `a kept report shows, deleting it removes the entry`() {
        val kept = Kept("BrickInventory crash report\nTime: 2026-12-07T10:00:00Z\nKind: crash")
        val vm = show(kept)
        assertTrue("a kept report shows", shows(R.string.crash_report_title))
        compose.onAllNodesWithText("Time: 2026-12-07T10:00:00Z").fetchSemanticsNodes().single()
        compose.onNode(hasText(compose.activity.getString(R.string.crash_report_delete)) and hasClickAction()).performClick()
        compose.waitForIdle()
        assertFalse("deleted, the entry is gone", shows(R.string.crash_report_title))
        assertTrue("the file waits for the undo message", kept.text != null)
        vm.removal.execute()
        compose.waitForIdle()
        assertTrue("the message ended, the file is gone", kept.text == null)
        assertFalse(shows(R.string.crash_report_title))
    }

    @Test
    fun `undo brings the report back and keeps the file`() {
        val kept = Kept("BrickInventory crash report\nTime: 2026-12-07T10:00:00Z\nKind: crash")
        val vm = show(kept)
        compose.onNode(hasText(compose.activity.getString(R.string.crash_report_delete)) and hasClickAction()).performClick()
        compose.waitForIdle()
        vm.removal.undo()
        compose.waitForIdle()
        assertTrue("back after undo", shows(R.string.crash_report_title))
        assertTrue("file kept", kept.text != null)
    }
}
