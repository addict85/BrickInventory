package ch.brickinventoryapp.share

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.screens.ReceivedScreen
import ch.brickinventoryapp.share.ui.viewmodel.ReceivedViewModel
import ch.brickinventoryapp.state.testing.testSession
import ch.brickinventoryapp.state.ui.viewmodel.PendingDeletions
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import kotlinx.coroutines.cancel
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Removing a received share takes its row away at once; „Rückgängig“ brings it back and nothing is ended, without
 * „Rückgängig“ the share is ended when the message closes.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   B  the shares flow without the removal filter → red “undo brings …” (row still there while marked)
 *
 * Counter-checks (planned, verify in test phase):
 *   A  removeReserve() calls repository.remove directly → red “undo brings …” (remove s1 in calls)
 *   C  ReceivedScreen without UndoMessage → red both (no „Rückgängig“, nothing removed)
 * Counter-checks (planned, verify in test phase):
 *   D  ReceivedViewModel with its own DeletionMark again instead of PendingDeletions.mark → red “a share removed
 *      on its own page …” (the list shows the row and no message)
 *   E  the removal executed in the page's scope (the list's execute a no-op) → red “… ended by the list”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp")
class ReceivedUndoTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val shares = FakeShares()
    private val pending = PendingDeletions(testSession())

    private fun show(): ReceivedViewModel {
        val vm = ReceivedViewModel(shares, pending)
        compose.setContent {
            val list by vm.shares.collectAsStateWithLifecycle()
            val removed by vm.removal.value.collectAsStateWithLifecycle()
            BrickInventoryManagerTheme {
                ReceivedScreen(
                    list,
                    onOpen = {},
                    onRemove = vm::removeReserve,
                    onBack = {},
                    removed = removed,
                    onUndo = vm.removal::undo,
                    onRemoveDone = vm.removal::execute
                )
            }
        }
        return vm
    }

    @Test
    fun `undo brings a removed share back and ends nothing`() {
        show()
        compose.onNodeWithContentDescription(ctx.getString(R.string.share_remove)).performClick()
        compose.onAllNodesWithTag("share-s1").assertCountEquals(0)
        compose.onNodeWithText(ctx.getString(R.string.common_undo)).performClick()
        compose.waitForIdle()
        compose.onAllNodesWithTag("share-s1").assertCountEquals(1)
        assertEquals(emptyList<String>(), shares.calls.filter { it.startsWith("remove") })
    }

    @Test
    fun `a removed share is ended when its message closes without undo`() {
        val vm = show()
        compose.onNodeWithContentDescription(ctx.getString(R.string.share_remove)).performClick()
        compose.waitForIdle()
        assertEquals("not before the message ends", emptyList<String>(), shares.calls.filter { it.startsWith("remove") })
        vm.removal.value.value?.let(vm.removal::execute)
        compose.waitForIdle()
        assertEquals(listOf("remove s1"), shares.calls.filter { it.startsWith("remove") })
    }

    @Test
    fun `a share removed on its own page offers undo on the list it leaves for and is ended by the list`() {
        val page = ReceivedViewModel(shares, pending)
        page.removeReserve("s1")
        // The share's page is gone with its ViewModel; the list takes its place.
        page.viewModelScope.cancel()
        val list = show()
        compose.waitForIdle()
        compose.onAllNodesWithTag("share-s1").assertCountEquals(0)
        compose.onNodeWithText(ctx.getString(R.string.share_removed, "Anna")).assertExists()
        compose.onNodeWithText(ctx.getString(R.string.common_undo)).assertExists()
        assertEquals("not before the message ends", emptyList<String>(), shares.calls.filter { it.startsWith("remove") })
        list.removal.value.value?.let(list.removal::execute)
        compose.waitForIdle()
        assertEquals("… ended by the list", listOf("remove s1"), shares.calls.filter { it.startsWith("remove") })
    }
}
