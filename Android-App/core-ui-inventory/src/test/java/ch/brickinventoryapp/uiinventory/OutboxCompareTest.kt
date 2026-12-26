package ch.brickinventoryapp.uiinventory

import android.content.Context
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.uiinventory.outbox.ChangeKind
import ch.brickinventoryapp.uiinventory.outbox.HeldChange
import ch.brickinventoryapp.uiinventory.outbox.WaitingChangesDialog
import ch.brickinventoryapp.uiinventory.outbox.WaitingList
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The comparison of a conflict reads each row with its column names, and it can be left without deciding.
 *
 * Counter-checks (to be measured red, :core-ui:testDebugUnitTest):
 *   CompareLine merging its texts again (semantics(mergeDescendants = true) for every row) → red
 *     (no node with „Quantity: server 3, this device 4“)
 *   the neutral TextButton(onClick = onClose) left out of dismissButton → red (no „Close“ to tap)
 *   A  the prices formatted without the currency → red (the amounts without „CHF“)
 *   that button calling onDrop instead of onClose → red „leaving decides nothing“
 */
@RunWith(RobolectricTestRunner::class)
class OutboxCompareTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    @Test
    fun `a comparison row names its columns, and Close leaves without deciding`() {
        val resent = mutableListOf<Long>()
        val dropped = mutableListOf<Long>()
        var closed = 0
        val held = HeldChange(
            3,
            ChangeKind.PART_CHANGED,
            "3001",
            conflict = true,
            mine = EntryValues(quantity = 4, unitPrice = Money(125_000)),
            server = EntryValues(quantity = 3, unitPrice = Money(99_500)),
        )
        compose.setContent {
            BrickInventoryManagerTheme {
                WaitingChangesDialog(
                    WaitingList(
                        emptyList(),
                        listOf(held),
                        resend = { resent += it },
                        dropHeld = { dropped += it },
                        currency = CurrencyCode.CHF
                    ) {}
                ) { closed++ }
            }
        }
        val compare = hasText(ctx.getString(R.string.outbox_server_state)) and hasClickAction()
        compose.onNode(compare).performClick()
        compose.waitForIdle()

        val quantity = ctx.getString(R.string.outbox_compare_quantity)
        compose.onNodeWithContentDescription(ctx.getString(R.string.outbox_compare_row_cd, quantity, "3", "4")).assertExists()

        // Without its currency an amount from another account's settings could not be told apart.
        val price = ctx.getString(R.string.outbox_compare_price)
        val (server, mine) = listOf(99_500L, 125_000L).map { fmtMoney(Money(it), CurrencyCode.CHF) }
        assertTrue(server, "CHF" in server)
        compose.onNodeWithContentDescription(ctx.getString(R.string.outbox_compare_row_cd, price, server, mine)).assertExists()

        compose.onNode(hasText(ctx.getString(R.string.detail_close)) and hasClickAction()).performClick()
        compose.waitForIdle()
        assertEquals("leaving decides nothing", emptyList<Long>(), resent + dropped)
        // Back on the list with the change still held, not out of the whole dialog.
        compose.onNode(compare).assertExists()
        assertEquals(0, closed)
    }
}
