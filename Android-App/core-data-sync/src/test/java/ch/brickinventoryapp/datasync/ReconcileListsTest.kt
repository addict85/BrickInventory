package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.dataapi.stock.OutboxState.DiscardedChange
import ch.brickinventoryapp.dataapi.stock.OutboxState.HeldChange
import ch.brickinventoryapp.dataapi.stock.OutboxState.WaitingChange
import ch.brickinventoryapp.dataapi.stock.OutboxState.WaitingChange.Kind
import ch.brickinventoryapp.dataapi.stock.ReconcileEvent
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.domain.FigureEntry
import ch.brickinventoryapp.model.domain.MissingParts
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PartEntry
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.model.domain.WantedRequest
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.HeldItem
import ch.brickinventoryapp.offline.Outbox.DiscardedItem
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What the outbox shows and lets the user decide, on the JVM: the waiting list names each kind
 * of edit with its amount, a held edit carries what it would set, a discard or a drop takes the
 * item out. Runs under pitest (core-data-sync).
 *
 * Counter-checks (run locally, each on its own):
 *   M kindAndAmount: SetMissing → null → red “every waiting edit names its kind and amount”
 *   kindAndAmount: EditFigure → FIGURE_DELETED → red “every waiting edit names its kind and amount”
 *   values(): EditFigure without blNumber → red “a held edit carries what it would set”
 *   discard() without `outbox.remove(id)` → red “discarding a waiting edit removes it and reloads its list”
 *   scheduleLeftover() without the waiting check → red “leftovers are scheduled only when something waits”
 */
class ReconcileListsTest {

    private val bench = OutboxBench()
    private val price = Money(12_5000)

    private val editings = listOf(
        Editing.RecordSet(EntryRequest("10305-1", quantity = 2)) to (Kind.SET_ADDED to 2),
        Editing.SetQuantity("10305-1", -1) to (Kind.SET_QUANTITY to -1),
        Editing.SetMissing("10305-1", MissingParts(mapOf(PartialKey("3001", 4) to 2), mapOf("sw0001" to 1))) to (Kind.SET_MISSING to 3),
        Editing.CreateWantedItem(WantedRequest("21330-1")) to (Kind.WANTED_ADDED to null),
        Editing.DeleteWantedItem("21330-1", Condition.NEW, null) to (Kind.WANTED_REMOVED to null),
        Editing.RecordPart(PartEntry("3001", quantity = 7)) to (Kind.PART_ADDED to 7),
        Editing.EditPart("3001", 5, QuantityChange(4), null) to (Kind.PART_CHANGED to null),
        Editing.DeletePart("3001", 5, null) to (Kind.PART_DELETED to null),
        Editing.RecordFigure(FigureEntry("sw0001", quantity = 3)) to (Kind.FIGURE_ADDED to 3),
        Editing.EditFigure("sw0001", QuantityChange(2), null) to (Kind.FIGURE_CHANGED to null),
        Editing.DeleteFigure("sw0001", null) to (Kind.FIGURE_DELETED to null),
    )

    @Test
    fun `every waiting edit names its kind and amount`() = runBlocking {
        editings.forEach { bench.enqueue(it.first) }
        val waiting = bench.reconcile.waiting().first()
        assertEquals(editings.map { it.second }, waiting.map { it.what to it.amount })
        assertEquals(editings.map { it.first.target }, waiting.map { it.target })
        assertEquals(WaitingChange(1, Kind.SET_ADDED, "10305-1", 500L, 2), waiting.first())
        assertEquals(editings.size, bench.reconcile.pending().first())
    }

    @Test
    fun `a held edit carries what it would set`() = runBlocking {
        val edits = listOf(
            Editing.EditPart("3001", 5, QuantityChange(4, unitPrice = price, condition = Condition.USED), null)
                to EntryValues(4, price, Condition.USED),
            Editing.EditFigure("sw0001", QuantityChange(2, unitPrice = price, condition = Condition.NEW, blNumber = "sw0001a"), null)
                to EntryValues(2, price, Condition.NEW, "sw0001a"),
            Editing.DeletePart("3001", 5, null) to EntryValues(deleted = true),
            Editing.DeleteFigure("sw0001", null) to EntryValues(deleted = true),
            Editing.DeleteWantedItem("21330-1", Condition.NEW, null) to EntryValues(deleted = true),
            Editing.RecordPart(PartEntry("3001", quantity = 7)) to EntryValues(quantity = 7),
            Editing.CreateWantedItem(WantedRequest("21330-1")) to EntryValues(),
        )
        val server = EntryValues(quantity = 1, version = "v9")
        edits.forEach { (e, _) -> bench.outbox.hold("a", HeldItem(0, e, 700L, conflict = true, server = server)) }
        bench.outbox.hold("a", HeldItem(0, Editing.SetQuantity("10305-1", 1), 800L, conflict = false, "gesperrt", 423))
        val held = bench.reconcile.held().first()
        assertEquals(edits.map { it.second }, held.take(edits.size).map { it.mine })
        assertEquals(HeldChange(100, Kind.PART_CHANGED, "3001", 700L, true, edits[0].second, server), held.first())
        assertEquals(
            HeldChange(107, Kind.SET_QUANTITY, "10305-1", 800L, false, EntryValues(quantity = 1), null, "gesperrt", 423),
            held.last()
        )
    }

    @Test
    fun `discarded hints are shown until acknowledged`() = runBlocking {
        bench.storage.rememberDiscarded("a", DiscardedItem("k1", "3001", "nein", 422, unreadable = true))
        assertEquals(listOf(DiscardedChange("k1", "3001", "nein", 422, unreadable = true)), bench.reconcile.discarded().first())
        bench.reconcile.acknowledge(bench.reconcile.discarded().first().single())
        assertEquals(emptyList<DiscardedChange>(), bench.reconcile.discarded().first())
    }

    @Test
    fun `discarding a waiting edit removes it and reloads its list`() = runBlocking {
        val id = bench.enqueue(Editing.RecordFigure(FigureEntry("sw0001")))
        bench.enqueue(Editing.SetQuantity("10305-1", 1))
        val events = async(start = CoroutineStart.UNDISPATCHED) {
            withTimeoutOrNull(500) { bench.reconcile.events.take(1).toList() }.orEmpty()
        }
        assertTrue(bench.reconcile.discard(id))
        assertEquals(listOf(ReconcileEvent.Sent(setOf(StockKind.MANUAL_FIGURES))), events.await())
        assertEquals(listOf("10305-1"), bench.waiting().map { it.editing.target })
        assertFalse("gone already", bench.reconcile.discard(id))
        val other = bench.waiting().single().id
        bench.area = null
        assertFalse("signed out", bench.reconcile.discard(other))
    }

    @Test
    fun `a held edit goes back into the outbox or is dropped`() = runBlocking {
        val part = Editing.EditPart("3001", 5, QuantityChange(4), null, base = "v1")
        bench.outbox.hold("a", HeldItem(0, part, 700L, conflict = true, server = EntryValues(quantity = 1, version = "v9")))
        bench.outbox.hold("a", HeldItem(0, Editing.SetQuantity("10305-1", 1), 700L, conflict = false))
        assertTrue(bench.reconcile.resend(100))
        assertEquals("again on the server's version", listOf(part.copy(base = "v9")), bench.waiting().map { it.editing })
        assertFalse(bench.reconcile.resend(100))
        assertTrue(bench.reconcile.dropHeld(101))
        assertFalse(bench.reconcile.dropHeld(101))
        assertEquals(emptyList<HeldChange>(), bench.reconcile.held().first())
    }

    @Test
    fun `leftovers are scheduled only when something waits`() = runBlocking {
        bench.reconcile.scheduleLeftover()
        assertEquals(0, bench.planned)
        bench.enqueue(Editing.SetQuantity("10305-1", 1))
        bench.reconcile.scheduleLeftover()
        assertEquals(1, bench.planned)
    }
}
