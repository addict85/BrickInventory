package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.data.repository.SendOutcome
import ch.brickinventoryapp.data.repository.classify
import ch.brickinventoryapp.data.repository.classifyDeletion
import ch.brickinventoryapp.dataapi.stock.ReconcileEvent
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.CreatedSet
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Collections

/**
 * The outbox is sent in order; an item goes out exactly once.
 * Runs against the logic ([Reconcile], [OfflineStore]) with in-memory stores
 * and a sender that records what it receives.
 *
 * Counter-checks:
 *   A  in OutboxStorage.first `minByOrNull` → `maxByOrNull` → red, among others, “a rejection discards …” (sent [3, 2, 1] instead of [1, 2, 3])
 *   B  in Reconcile.answered `run.blocked += p.orderKey()` left out → red „what goes later holds up its own
 *      entry …“ (the first run tries 1001-1 again instead of 1002-1; 20.12.2026 — before the order per entry this
 *      test held the whole outbox behind one „later“)
 *   C  in Abgleich the lock removed (`lock.withLock` → `run`) → red
 *      „two runs at once send nothing twice“ (sent [1, 1, 2])
 *   D  in classifyError 401 taken out of the exception list → red “an expired session discards nothing”
 *   E  in Reconcile.discard the recording left out → red “a rejection discards and records it …”
 *   (F and G measured)
 *   F  in Reconcile.send `p.key` → `java.util.UUID.randomUUID().toString()`
 *      → red “what goes later … is repeated under its key”
 *   G  in classifyDeletion the 404 exception removed → red “on deleting …”
 *   H  in Reconcile.send the scope check removed before sending → red “an account switch before sending …” (patch outbox-without-check-before-send)
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   discarded-not-recorded  a rejected edit is removed without being recorded
 *       → red “a rejection discards and records it, even without an observer, the rest continues”
 */
class OutboxSyncTest {

    private fun quantity(n: Int) = Editing.SetQuantity("100$n-1", 1)

    private class Sender(val response: (Editing) -> SendOutcome = { SendOutcome.Accepted() }) : EditingSender {
        val sent: MutableList<Editing> = Collections.synchronizedList(mutableListOf())
        val key: MutableList<String> = Collections.synchronizedList(mutableListOf())
        var brake: CompletableDeferred<Unit>? = null
        override suspend fun send(b: Editing, key: String): SendOutcome {
            sent += b
            this.key += key
            brake?.await()
            return response(b)
        }

        override suspend fun adopt(set: CreatedSet, area: String) = Unit
    }

    /** Store and outbox held separately: the test checks the outbox, the store doesn't show it. */
    private class World(area: suspend () -> String? = { "konto-a" }) {
        val outbox = OutboxStorage()
        val store = testOfflineStore(StorageInventory(), outbox, area)
        fun sync(s: Sender) = Reconcile(store, outbox, s)
    }

    private fun numbers(s: Sender) = s.sent.map { (it as Editing.SetQuantity).setNumber.removePrefix("100").removeSuffix("-1").toInt() }

    @Test
    fun `sends in order and empties the outbox`() = runBlocking {
        val w = World()
        val a = w.store
        for (n in 1..3) a.queue.buffer(quantity(n))
        val s = Sender()
        assertEquals(ReconcileOutcome.DONE, w.sync(s).send())
        assertEquals(listOf(1, 2, 3), numbers(s))
        assertEquals(0, w.outbox.all("konto-a").size)
    }

    @Test
    fun `what goes later holds up its own entry and is repeated under its key`() = runBlocking {
        val w = World()
        val a = w.store
        // Two edits of set 1001-1, one of 1002-1: the order holds per entry, not across the outbox.
        a.queue.buffer(quantity(1))
        a.queue.buffer(Editing.SetQuantity("1001-1", 2))
        a.queue.buffer(quantity(2))
        var network = false
        val s = Sender { if (network || (it as Editing.SetQuantity).setNumber != "1001-1") SendOutcome.Accepted() else SendOutcome.Later }
        assertEquals(ReconcileOutcome.LATER, w.sync(s).send())
        assertEquals("behind the first “later” only another entry goes out", listOf(1, 2), numbers(s))
        val front = w.outbox.first("konto-a")!!
        assertEquals("the attempt counts", 1, front.attempts)
        assertEquals("the second edit of the entry still waits", 2, w.outbox.all("konto-a").size)
        network = true
        assertEquals(ReconcileOutcome.DONE, w.sync(s).send())
        assertEquals("the same item is repeated, then the one behind it", listOf(1, 2, 1, 1), numbers(s))
        assertEquals("the repetition carries the first key", s.key[0], s.key[2])
        assertEquals("every other item a key of its own", 3, s.key.toSet().size)
    }

    @Test
    fun `a rejection discards and records it, even without an observer, the rest continues`() = runBlocking {
        val w = World()
        val a = w.store
        for (n in 1..3) a.queue.buffer(quantity(n))
        val s =
            Sender { b ->
                if ((b as Editing.SetQuantity).setNumber == "1002-1") {
                    SendOutcome.Rejected(
                        "gibt es nicht",
                        404
                    )
                } else {
                    SendOutcome.Accepted()
                }
            }
        val sync = w.sync(s)
        val events = mutableListOf<ReconcileEvent>()
        val collector = launch { sync.events.collect { events += it } }
        yield()
        assertEquals(ReconcileOutcome.DONE, sync.send())
        yield()
        collector.cancel()
        assertEquals(listOf(1, 2, 3), numbers(s))
        // Only asked now: a transient event would be lost without an observer.
        val discarded = sync.discarded().first().single()
        assertEquals("1002-1", discarded.target)
        assertEquals("gibt es nicht", discarded.message)
        assertTrue(
            "the list is reloaded so the local assumption disappears: $events",
            events.any { it is ReconcileEvent.Sent }
        )
        assertEquals(0, w.outbox.all("konto-a").size)
    }

    @Test
    fun `two runs at once send nothing twice`() = runBlocking {
        val w = World()
        val a = w.store
        for (n in 1..2) a.queue.buffer(quantity(n))
        val s = Sender().apply { brake = CompletableDeferred() }
        val sync = w.sync(s)
        val first = async { sync.send() }
        val second = async { sync.send() }
        // Both runs have started, the first is hanging in sending the first item.
        repeat(5) { yield() }
        s.brake!!.complete(Unit)
        first.await()
        second.await()
        assertEquals("every item exactly once", listOf(1, 2), numbers(s))
    }

    @Test
    fun `an expired session discards nothing`() {
        assertEquals(SendOutcome.Later, classify(Outcome.Failure.Rejected()))
        assertEquals(SendOutcome.Later, classify(Outcome.Failure.Server(429)))
        assertEquals(SendOutcome.Later, classify(Outcome.Failure.Server(503)))
        assertEquals(SendOutcome.Later, classify(Outcome.Failure.Network()))
        assertEquals(SendOutcome.Rejected("nein", 400), classify(Outcome.Failure.Server(400, "nein")))
        assertEquals(
            "2xx without a body has arrived",
            SendOutcome.Accepted(),
            classify(Outcome.Failure.EmptyResponse())
        )
    }

    @Test
    fun `on deleting “no longer exists” counts as arrived, anything else not`() {
        assertEquals(SendOutcome.Accepted(), classifyDeletion(Outcome.Failure.Server(404, "weg")))
        assertEquals(SendOutcome.Rejected("nein", 403), classifyDeletion(Outcome.Failure.Server(403, "nein")))
        assertEquals(SendOutcome.Later, classifyDeletion(Outcome.Failure.Network()))
        assertEquals(
            "outside deleting 404 stays a rejection",
            SendOutcome.Rejected("weg", 404),
            classify(Outcome.Failure.Server(404, "weg"))
        )
    }

    @Test
    fun `after too many attempts it discards instead of waiting forever`() = runBlocking {
        val w = World()
        val a = w.store
        a.queue.buffer(quantity(1))
        val s = Sender { SendOutcome.Later }
        repeat(Reconcile.MAX_ATTEMPTS - 1) { assertEquals(ReconcileOutcome.LATER, w.sync(s).send()) }
        assertEquals(ReconcileOutcome.DONE, w.sync(s).send())
        assertEquals(0, w.outbox.all("konto-a").size)
    }

    @Test
    fun `an account switch before sending sends no item with the new account`() = runBlocking {
        var account = "konto-a"
        var switchAfterQuery = false
        val w = World {
            account.also {
                if (switchAfterQuery) {
                    account = "konto-b"
                    switchAfterQuery = false
                }
            }
        }
        val a = w.store
        for (n in 1..2) a.queue.buffer(quantity(n))
        // The run starts under konto-a; before the first send, konto-b already applies.
        switchAfterQuery = true
        val s = Sender()
        assertEquals(ReconcileOutcome.NOT_SIGNED_IN, w.sync(s).send())
        assertEquals(
            "no item of konto-a goes out with the token of konto-b",
            emptyList<Editing>(),
            s.sent.toList()
        )
        assertEquals(2, w.outbox.all("konto-a").size)
    }

    @Test
    fun `without sign-in nothing is sent`() = runBlocking {
        val w = World { null }
        val a = w.store
        val s = Sender()
        assertEquals(false, a.queue.buffer(quantity(1)))
        assertEquals(ReconcileOutcome.NOT_SIGNED_IN, w.sync(s).send())
        assertEquals(emptyList<Editing>(), s.sent.toList())
    }
}
