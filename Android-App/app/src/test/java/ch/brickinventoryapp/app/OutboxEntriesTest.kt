package ch.brickinventoryapp.app

import ch.brickinventoryapp.dataapi.stock.OutboxState
import ch.brickinventoryapp.model.domain.EntryValues
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The outbox as the list shows it: the data layer's kinds and refusals translated for core-ui (uiinventory).
 *
 * Counter-checks (each made by hand, the named test turned red):
 *   PART_CHANGED → ChangeKind.PART_DELETED in Kind.shown() → "every kind keeps its meaning" (PART_CHANGED)
 *   `forbidden = httpCode == 409` → "only a refusal for lack of permission is final" (403 not forbidden)
 *   `expired = false` → same test (expired lost)
 */
class OutboxEntriesTest {

    @Test
    fun `every kind keeps its meaning`() {
        for (kind in OutboxState.WaitingChange.Kind.entries) {
            val shown = OutboxState.WaitingChange(7, kind, "10276-1", 1_000L, amount = 2).shown()
            assertEquals(kind.name, shown.what.name)
            assertEquals(listOf(7L, 1_000L), listOf(shown.id, shown.created))
            assertEquals("10276-1", shown.target)
            assertEquals(2, shown.amount)
        }
    }

    @Test
    fun `only a refusal for lack of permission is final`() {
        fun held(code: Int?, expired: Boolean = false) = OutboxState.HeldChange(
            3, OutboxState.WaitingChange.Kind.PART_CHANGED, "3001", 1_000L, conflict = false,
            mine = EntryValues(quantity = 4), message = "Nein", httpCode = code, expired = expired,
        ).shown()
        assertTrue("403: no permission, sending again does not help", held(403).forbidden)
        assertFalse("409 may pass on another attempt", held(409).forbidden)
        assertFalse("no answer at all", held(null).forbidden)
        val expired = held(null, expired = true)
        assertTrue(expired.expired)
        assertEquals("Nein", expired.message)
        assertEquals(4, expired.mine.quantity)
    }
}
