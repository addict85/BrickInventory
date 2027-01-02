package ch.brickinventoryapp.collection

import ch.brickinventoryapp.collection.ui.CheckPhase
import ch.brickinventoryapp.collection.ui.CheckStep
import ch.brickinventoryapp.collection.ui.Entry
import ch.brickinventoryapp.collection.ui.EntryUiState
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The check display before adding: show it and clear it again, each run only its own.
 *
 * Counter-checks:
 *   (a) done() with no effect → red: “done clears the display …”
 *   (b) show() without `current === this` → red: “an entry sent to the background …” (its next step shows again)
 *   (c) done() without `current === this` → red: the same test (it clears the next scan's display)
 */
class EntryTest {

    @Test
    fun `done clears the display, even after a phase change`() {
        val e = Entry()
        val run = e.begin(writing = false)
        run.show("4006381333931", CheckPhase.BARCODE)
        run.show("10305-1", CheckPhase.STOCK)
        assertEquals(CheckStep("10305-1", CheckPhase.STOCK), e.state.value.check)
        run.done()
        assertEquals(EntryUiState(), e.state.value)
    }

    @Test
    fun `an entry sent to the background neither comes back nor clears the next display`() {
        val e = Entry()
        val creating = e.begin(writing = true)
        creating.show("10305-1", CheckPhase.CREATE_MASTER_DATA)
        assertEquals("the server already creates it", true, e.state.value.check?.writing)
        e.dismiss()
        creating.show("10305-1", CheckPhase.CREATE_IMAGE)
        assertEquals("its next step stays unseen", EntryUiState(), e.state.value)

        e.begin(writing = false).show("75192-1", CheckPhase.STOCK)
        creating.done()
        assertEquals("the next scan keeps its display", CheckStep("75192-1", CheckPhase.STOCK), e.state.value.check)
    }
}
