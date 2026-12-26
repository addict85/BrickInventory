package ch.brickinventoryapp.uistate

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * A list's offline hint tells the scaffold when it appears and when it leaves, so the scaffold's bar comes back.
 *
 * Counter-check:
 *   A  hintShown() counting up either way → red “hints that left are no longer counted”
 */
class OutboxNoticeTest {

    @Test
    fun `hints that left are no longer counted`() {
        var hints = 0
        val notice = OutboxNotice(pending = 2, onHint = { hints += it })
        notice.hintShown(true)
        notice.hintShown(true)
        notice.hintShown(false)
        assertEquals(1, hints)
        notice.hintShown(false)
        assertEquals(0, hints)
    }

    @Test
    fun `outside a scaffold nothing waits`() {
        OutboxNotice.None.hintShown(true)
        assertEquals(0, OutboxNotice.None.pending)
        assertEquals(null, OutboxNotice.None.onShow)
    }
}
