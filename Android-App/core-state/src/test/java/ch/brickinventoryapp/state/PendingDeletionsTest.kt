package ch.brickinventoryapp.state

import ch.brickinventoryapp.state.testing.testSession
import ch.brickinventoryapp.state.ui.viewmodel.PendingDeletions
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The tab and the detail page above it each use their own ViewModel, yet share one delete mark: what the detail
 * marks, the tab offers to undo and carries out exactly once. A mark never crosses a sign-out.
 *
 * Counter-checks (as patches):
 *   own-slot-per-mark     mark() returns a fresh DeletionMark each time → red „the tab sees what the detail marked“
 *   double-delete         execute() without compareAndSet deletes twice → red „deleted once …“ (two deletions)
 *   no-session-reset      slot() keeps old marks after logouts changed → red „a new session starts without …“
 *   deleted-after-logout  execute() ignores the stamp → red „… and never deletes for the old account“
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PendingDeletionsTest {

    private val scope = TestScope(UnconfinedTestDispatcher())

    @Test
    fun `the tab sees what the detail marked and both screens delete it once`() {
        val deletions = PendingDeletions(testSession())
        val deleted = mutableListOf<String>()
        val detail = deletions.mark<String>("part", scope) { deleted += "detail:$it" }
        val tab = deletions.mark<String>("part", scope) { deleted += "tab:$it" }
        detail.reserve("3001")
        assertEquals("the tab sees what the detail marked", "3001", tab.value.value)
        tab.execute()
        detail.execute()
        assertEquals("deleted once, by the screen that ended the snackbar", listOf("tab:3001"), deleted)
        assertNull(detail.value.value)
    }

    @Test
    fun `undo in the tab brings the entry back for the detail too`() {
        val deletions = PendingDeletions(testSession())
        val detail = deletions.mark<String>("part", scope) {}
        val tab = deletions.mark<String>("part", scope) {}
        detail.reserve("3001")
        tab.undo()
        assertNull(detail.value.value)
    }

    @Test
    fun `a new session starts without the old marks and never deletes for the old account`() {
        val session = testSession()
        val deletions = PendingDeletions(session)
        val deleted = mutableListOf<String>()
        val old = deletions.mark<String>("part", scope) { deleted += it }
        old.reserve("3001")
        session.loggedOut()
        // The old screen's snackbar ends after the sign-out: its token belonged to the previous account.
        old.execute()
        val fresh = deletions.mark<String>("part", scope) { deleted += it }
        assertNull("a new session starts without the old marks", fresh.value.value)
        assertEquals(emptyList<String>(), deleted)
    }
}
