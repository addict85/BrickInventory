package ch.brickinventoryapp.account

import androidx.activity.ComponentActivity
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import ch.brickinventoryapp.account.ui.screens.CrashReportCard
import ch.brickinventoryapp.account.ui.viewmodel.CrashReportViewModel
import ch.brickinventoryapp.model.util.CrashReports
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * „Letzter Absturz“ appears in the settings only while a report is kept, and goes once it is deleted.
 *
 * Counter-checks (seen red): CrashReportCard without its `?: return` (shown with an empty report)
 *   → red “without a report there is no entry”; CrashReportViewModel.delete() without `changed.request()`
 *   → red “deleted, the entry is gone”.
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
    private fun show(reports: CrashReports) {
        val vm = CrashReportViewModel(reports, Dispatchers.Unconfined)
        compose.setContent {
            BrickInventoryManagerTheme {
                val report by vm.latest.collectAsState()
                CrashReportCard(report, vm::delete)
            }
        }
        compose.waitForIdle()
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
        show(kept)
        assertTrue("a kept report shows", shows(R.string.crash_report_title))
        val _ = compose.onAllNodesWithText("Time: 2026-12-07T10:00:00Z").fetchSemanticsNodes().single()
        compose.onNode(hasText(compose.activity.getString(R.string.crash_report_delete)) and hasClickAction()).performClick()
        compose.waitForIdle()
        // The question's own button confirms.
        compose.onAllNodesWithText(compose.activity.getString(R.string.crash_report_delete))
            .fetchSemanticsNodes().size.let { assertTrue("the question asks", it >= 2) }
        compose.onAllNodesWithText(compose.activity.getString(R.string.crash_report_delete))[1].performClick()
        compose.waitForIdle()
        assertFalse("deleted, the entry is gone", shows(R.string.crash_report_title))
    }
}
