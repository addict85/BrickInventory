package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.data.repository.SendOutcome
import ch.brickinventoryapp.dataapi.stock.ReconcileEvent
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.CreatedSet
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.HeldItem
import ch.brickinventoryapp.offline.Outbox.DiscardedItem
import ch.brickinventoryapp.offline.Slots
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * One send run of the outbox on the JVM: in order, an item leaves only on a verdict, the order
 * holds behind a „later“, conflicts and retryable refusals are held, the account must not change
 * mid-run. Runs under pitest (core-data-sync).
 *
 * Counter-checks (each on its own):
 *   A  `affected += p.editing.kind` after Accepted removed → red “accepted items leave in order”
 *   B  `if (store.area() != area)` check removed → red “an account switch stops the run before the next send”
 *   E  forThisSession() taken after the area check (27.12.2026) → red “the session is taken before …”
 *   F  the session in send() taken after the account → red “a created set of an account that just ended …”
 *   C  `code in RETRYABLE` → `code !in RETRYABLE` → red “a refusal another attempt may overcome is held, a final one not”
 *   G  `!e.alreadySent` dropped in discard() → red “an edit the server had already taken is named, not offered again”
 *   D  `p.attempts + 1 < MAX_ATTEMPTS` → `p.attempts < MAX_ATTEMPTS` → red “after the last attempt the item is discarded and held”
 *   `reportFinished(…)` struck in sendAll → red “a list reloads as soon as its last waiting item went out” (one event at the end)
 *   `send()` back under `lock` (the outbox lock held over the network call) → red “discarding another item
 *      answers while a send hangs” (timeout)
 *   (not measured) heads() taking every item instead of the first per entry → red “later keeps the item
 *      and holds back only its own entry” (k-3001-b is sent); sendAll returning on the first „later“ as before → red
 *      there too (10305-1 not sent); STOP_AFTER_LATER check removed → red “two later answers in a row end the run”
 *
 * Counter-checks (not measured):
 *   `adoptCreated(area)` struck before the run in `send()` → red “a created set is adopted once …” (only "new")
 *   `created(…)` → `null` in `settle` → red “a created set is adopted once …” (only "old")
 */
class ReconcileSendTest {

    private val bench = OutboxBench()
    private val part = Editing.EditPart("3001", 5, QuantityChange(4), owner = null, base = "v1")

    private fun run() = runBlocking { bench.reconcile.send() }

    /** The events a run emits, collected while it runs. */
    private fun runWithEvents(count: Int = 1): Pair<ReconcileOutcome, List<ReconcileEvent>> = runBlocking {
        val events = async(start = CoroutineStart.UNDISPATCHED) {
            withTimeoutOrNull(500) { bench.reconcile.events.take(count).toList() }.orEmpty()
        }
        bench.reconcile.send() to events.await()
    }

    @Test
    fun `accepted items leave in order`() = runBlocking {
        bench.enqueue(Editing.SetQuantity("10305-1", 1))
        bench.enqueue(part)
        val (outcome, events) = runWithEvents(count = 2)
        assertEquals(ReconcileOutcome.DONE, outcome)
        assertEquals(listOf("10305-1" to "k-10305-1", "3001" to "k-3001"), bench.sender.sent)
        assertTrue(bench.waiting().isEmpty())
        assertEquals(
            "the lists of both kinds reload",
            listOf(ReconcileEvent.Sent(setOf(StockKind.SETS)), ReconcileEvent.Sent(setOf(StockKind.MANUAL_PARTS))),
            events
        )
        assertEquals("the unreadable ones are reported first", listOf("a"), bench.outbox.cleaned)
    }

    @Test
    fun `a created set is adopted once under its queued number, one a dead run left first`() = runBlocking {
        val left = bench.enqueue(Editing.RecordSet(EntryRequest(setNumber = "6000")), key = "old")
        bench.storage.accept("a", left, null, CreatedSet("old", "6000", "6000-1"))
        bench.enqueue(Editing.RecordSet(EntryRequest(setNumber = "7820")), key = "new")
        bench.sender.answer("7820", SendOutcome.Accepted(createdSet = "7820-1"))
        bench.enqueue(part)

        assertEquals(ReconcileOutcome.DONE, bench.reconcile.send())

        assertEquals(
            listOf(CreatedSet("old", "6000", "6000-1") to "a", CreatedSet("new", "7820", "7820-1") to "a"),
            bench.sender.adopted
        )
        assertEquals(emptyList<CreatedSet>(), bench.outbox.createdSets("a"))
    }

    @Test
    fun `an empty outbox is done without an event`() {
        val (outcome, events) = runWithEvents()
        assertEquals(ReconcileOutcome.DONE, outcome)
        assertEquals(emptyList<ReconcileEvent>(), events)
    }

    @Test
    fun `signed out nothing is sent`() = runBlocking {
        bench.enqueue(part)
        bench.area = null
        assertEquals(ReconcileOutcome.NOT_SIGNED_IN, run())
        assertEquals(emptyList<Pair<String, String>>(), bench.sender.sent)
    }

    @Test
    fun `an account switch stops the run before the next send`() = runBlocking {
        bench.enqueue(Editing.SetQuantity("10305-1", 1))
        bench.enqueue(part)
        bench.sender.beforeSend = { bench.area = "b" }
        bench.area = "a"
        // The first send switches the account; the second item must not go out under it.
        val outcome = run()
        assertEquals(ReconcileOutcome.NOT_SIGNED_IN, outcome)
        assertEquals(listOf("10305-1"), bench.sender.sent.map { it.first })
        assertEquals(listOf("3001"), bench.storage.all("a").map { it.editing.target })
    }

    @Test
    fun `the session is taken before the account is compared`() = runBlocking {
        bench.enqueue(part)
        // A switch as the run takes its session again for the send: the sender holds the next account's session, so
        // only the comparison can stop the run.
        var taken = 0
        bench.sender.onSession = { if (++taken == 2) bench.area = "b" }
        assertEquals(ReconcileOutcome.NOT_SIGNED_IN, run())
        assertEquals(emptyList<Pair<String, String>>(), bench.sender.sent)
    }

    @Test
    fun `a created set of an account that just ended is not asked for`() = runBlocking {
        val left = bench.enqueue(Editing.RecordSet(EntryRequest(setNumber = "6000")), key = "old")
        bench.storage.accept("a", left, null, CreatedSet("old", "6000", "6000-1"))
        bench.sender.onSession = { bench.area = null }
        assertEquals(ReconcileOutcome.NOT_SIGNED_IN, run())
        assertEquals(emptyList<Pair<CreatedSet, String>>(), bench.sender.adopted)
    }

    @Test
    fun `later keeps the item and holds back only its own entry`() = runBlocking {
        bench.enqueue(part)
        bench.enqueue(part.copy(change = QuantityChange(5)), key = "k-3001-b")
        bench.enqueue(Editing.SetQuantity("10305-1", 1))
        bench.sender.answer("3001", SendOutcome.Later)
        val (outcome, events) = runWithEvents()
        assertEquals("the waiting item is tried again later", ReconcileOutcome.LATER, outcome)
        assertEquals("another entry passes, the same entry waits", listOf("3001", "10305-1"), bench.sender.sent.map { it.first })
        assertEquals(listOf(1, 0), bench.waiting().map { it.attempts })
        assertEquals(listOf("k-3001", "k-3001-b"), bench.waiting().map { it.key })
        assertEquals("only the passed entry's list reloads", listOf(ReconcileEvent.Sent(setOf(StockKind.SETS))), events)
    }

    @Test
    fun `two later answers in a row end the run`() = runBlocking {
        bench.enqueue(part)
        bench.enqueue(Editing.SetQuantity("10305-1", 1))
        bench.enqueue(Editing.SetQuantity("21330-1", 1))
        bench.sender.answer("3001", SendOutcome.Later)
        bench.sender.answer("10305-1", SendOutcome.Later)
        assertEquals(ReconcileOutcome.LATER, run())
        assertEquals("no network: the third entry is not tried", listOf("3001", "10305-1"), bench.sender.sent.map { it.first })
    }

    @Test
    fun `after the last attempt the item is discarded and held`() = runBlocking {
        bench.enqueue(part, key = "")
        repeat(Reconcile.MAX_ATTEMPTS - 2) { bench.storage.attemptFailed(bench.waiting().single().id) }
        bench.sender.answer("3001", SendOutcome.Later, SendOutcome.Later)
        assertEquals("one attempt is left", ReconcileOutcome.LATER, run())
        val id = bench.waiting().single().id
        assertEquals(ReconcileOutcome.DONE, run())
        assertTrue(bench.waiting().isEmpty())
        assertEquals(
            "without a key the hint names the item",
            listOf(DiscardedItem("posten-$id", "3001", "", null)),
            bench.storage.discarded("a").first()
        )
        assertEquals(listOf(HeldItem(100, part, 500L, conflict = false, "", null)), bench.outbox.heldItems())
    }

    @Test
    fun `a refusal another attempt may overcome is held, a final one not`() = runBlocking {
        for (code in listOf(403, 404, 409, 423, 422)) bench.enqueue(Editing.SetQuantity("s$code", 1))
        bench.enqueue(Editing.SetQuantity("refusal", 1))
        for (code in listOf(403, 404, 409, 423, 422)) bench.sender.answer("s$code", SendOutcome.Rejected("nein $code", code))
        bench.sender.answer("refusal", SendOutcome.Rejected("abgelehnt", null))
        assertEquals(ReconcileOutcome.DONE, run())
        assertEquals(listOf("s403", "s404", "s409", "s423", "s422", "refusal"), bench.storage.discarded("a").first().map { it.target })
        assertEquals(listOf(422), bench.storage.discarded("a").first().filter { it.target == "s422" }.map { it.httpCode })
        assertEquals(
            listOf("s403" to 403, "s404" to 404, "s409" to 409, "s423" to 423, "refusal" to null),
            bench.outbox.heldItems().map { it.editing.target to it.httpCode }
        )
        assertEquals("nein 403", bench.outbox.heldItems().first().message)
        assertTrue(bench.waiting().isEmpty())
    }

    /** Held, „Erneut versuchen“ would book it a second time under a new key. */
    @Test
    fun `an edit the server had already taken is named, not offered again`() = runBlocking {
        bench.enqueue(part, key = "k-1")
        bench.store.adopt(Slots.MANUAL_PARTS, listOf(ManualPartView(partNumber = "3001", colorId = 5)), "a", tags = listOf("t"))
        bench.sender.answer("3001", SendOutcome.Rejected("x", 409, alreadySent = true))
        assertEquals(ReconcileOutcome.DONE, run())
        assertEquals(listOf(DiscardedItem("k-1", "3001", "x", 409, alreadySent = true)), bench.storage.discarded("a").first())
        assertEquals(emptyList<HeldItem>(), bench.outbox.heldItems())
        assertNull("the list is fetched whole", bench.store.tags.of(Slots.MANUAL_PARTS, "a"))
    }

    @Test
    fun `a conflict is held with the server's state`() = runBlocking {
        val server = EntryValues(quantity = 9, version = "v7")
        bench.enqueue(part)
        bench.sender.answer("3001", SendOutcome.Conflict(server))
        val (outcome, events) = runWithEvents()
        assertEquals(ReconcileOutcome.DONE, outcome)
        assertEquals(listOf(HeldItem(100, part, 500L, conflict = true, server = server)), bench.outbox.heldItems())
        assertTrue(bench.waiting().isEmpty())
        assertEquals(emptyList<DiscardedItem>(), bench.storage.discarded("a").first())
        assertEquals(listOf(ReconcileEvent.Sent(setOf(StockKind.MANUAL_PARTS))), events)
    }

    @Test
    fun `later edits of the same entry move to the version the accepted one made`() = runBlocking {
        bench.enqueue(part, key = "first")
        bench.sender.versions["first"] = "v2"
        run()
        assertEquals(listOf(listOf("a", part.entryKey, "v1", "v2")), bench.outbox.rebases)
    }

    @Test
    fun `a sender that names no version moves nothing`() = runBlocking {
        val plain = Reconcile(bench.store, bench.outbox, answering { _, _ -> SendOutcome.Accepted() })
        bench.enqueue(part)
        assertEquals(ReconcileOutcome.DONE, plain.send())
        assertEquals(emptyList<List<String>>(), bench.outbox.rebases)
    }

    @Test
    fun `no rebase without entry, base or new version`() = runBlocking {
        bench.enqueue(Editing.SetQuantity("10305-1", 1), key = "set")
        bench.sender.versions["set"] = "v2"
        bench.enqueue(part.copy(base = null), key = "unbased")
        bench.sender.versions["unbased"] = "v2"
        bench.enqueue(part, key = "unversioned")
        run()
        assertEquals(emptyList<List<String>>(), bench.outbox.rebases)
    }

    @Test
    fun `a list reloads as soon as its last waiting item went out`() = runBlocking {
        val log = mutableListOf<String>()
        val collector = launch(Dispatchers.Unconfined) { bench.reconcile.events.collect { log += "reload $it" } }
        bench.enqueue(Editing.SetQuantity("10305-1", 1))
        bench.enqueue(part)
        bench.enqueue(part.copy(change = QuantityChange(5)), key = "second")
        bench.sender.beforeSend = { log += "send" }

        run()
        collector.cancel()

        assertEquals(
            listOf(
                "send",
                "reload ${ReconcileEvent.Sent(setOf(StockKind.SETS))}",
                "send",
                "send",
                "reload ${ReconcileEvent.Sent(setOf(StockKind.MANUAL_PARTS))}"
            ),
            log
        )
    }

    @Test
    fun `discarding another item answers while a send hangs`() = runBlocking {
        val started = CompletableDeferred<Unit>()
        val gate = CompletableDeferred<Unit>()
        val hanging = Reconcile(
            bench.store,
            bench.outbox,
            answering { b, _ ->
                if (b.target == "3001") {
                    started.complete(Unit)
                    gate.await()
                }
                SendOutcome.Accepted()
            }
        )
        val first = bench.enqueue(part)
        val second = bench.enqueue(Editing.SetQuantity("10305-1", 1))
        val run = async(Dispatchers.Default) { hanging.send() }
        withTimeout(5_000) { started.await() }

        assertTrue("another item goes at once", withTimeout(1_000) { hanging.discard(second) })
        assertTrue("the one going out is not dropped mid-send", !withTimeout(1_000) { hanging.discard(first) })

        gate.complete(Unit)
        assertEquals(ReconcileOutcome.DONE, run.await())
        assertTrue(bench.waiting().isEmpty())
    }
}
