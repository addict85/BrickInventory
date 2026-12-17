package ch.brickinventoryapp.data

import ch.brickinventoryapp.data.local.EditingSender
import ch.brickinventoryapp.data.local.Reconcile
import ch.brickinventoryapp.data.local.SendOutcome
import ch.brickinventoryapp.dataapi.stock.Baseline.WaitingChange
import ch.brickinventoryapp.dataapi.stock.ReconcileEvent
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.CreatedSet
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Collections

/**
 * „Wartende Änderungen“: what waits is listed in sending order, and a change can be dropped before
 * it goes out — exactly once, never while it is being sent.
 *
 * Counter-checks (measured 02.12.2026, each red on its own):
 *   Reconcile.discard without `outbox.remove` → red "a discarded change is never sent …"
 *   the Sent event left out of discard → that test never finished (no reload event); hence the timeout
 *   discard under its own lock instead of the send lock → red "a change being sent cannot be discarded"
 *   Reconcile's mapping with RecordSet's quantity left out → red "the list names …"
 */
class OutboxDiscardTest {

    private class Sender : EditingSender {
        val sent: MutableList<Editing> = Collections.synchronizedList(mutableListOf())
        var brake: CompletableDeferred<Unit>? = null
        val arrived = CompletableDeferred<Unit>()
        override suspend fun send(b: Editing, key: String): SendOutcome {
            sent += b
            arrived.complete(Unit)
            brake?.await()
            return SendOutcome.Accepted()
        }

        override suspend fun adopt(set: CreatedSet, area: String) = Unit
    }

    private val outbox = OutboxStorage()
    private val store = testOfflineStore(StorageInventory(), outbox, { "konto-a" })
    private val sender = Sender()
    private val sync = Reconcile(store, outbox, sender)

    @Test
    fun `the list names each waiting change in sending order`() = runBlocking {
        store.queue.buffer(Editing.RecordSet(EntryRequest(setNumber = "10276-1", quantity = 2)))
        store.queue.buffer(Editing.SetQuantity("10001-1", -1))
        store.queue.buffer(Editing.DeletePart("3001", 11, null))
        val l = sync.waiting().first()
        assertEquals(
            listOf(
                WaitingChange.Kind.SET_ADDED to "10276-1",
                WaitingChange.Kind.SET_QUANTITY to "10001-1",
                WaitingChange.Kind.PART_DELETED to "3001"
            ),
            l.map { it.what to it.target }
        )
        assertEquals(listOf(2, -1, null), l.map { it.amount })
    }

    @Test
    fun `a discarded change is never sent and its list is fetched again`() = runBlocking {
        store.queue.buffer(Editing.RecordSet(EntryRequest(setNumber = "10276-1")))
        store.queue.buffer(Editing.SetQuantity("10001-1", 1))
        val events = async(start = CoroutineStart.UNDISPATCHED) { sync.events.first() }
        assertTrue(sync.discard(sync.waiting().first().first().id))
        assertEquals(ReconcileEvent.Sent(setOf(StockKind.SETS)), withTimeout(5_000) { events.await() })
        sync.send()
        assertEquals(listOf<Editing>(Editing.SetQuantity("10001-1", 1)), sender.sent.toList())
        assertEquals(0, sync.waiting().first().size)
    }

    @Test
    fun `a change being sent cannot be discarded`() = runBlocking {
        store.queue.buffer(Editing.SetQuantity("10001-1", 1))
        val id = sync.waiting().first().single().id
        sender.brake = CompletableDeferred()
        val sending = launch { sync.send() }
        sender.arrived.await()
        val discard = async { sync.discard(id) }
        yield()
        sender.brake!!.complete(Unit)
        sending.join()
        assertFalse("already on its way", discard.await())
        assertEquals(1, sender.sent.size)
    }
}
