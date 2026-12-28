package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.data.repository.SendOutcome
import ch.brickinventoryapp.dataapi.stock.ReconcileEvent
import ch.brickinventoryapp.model.domain.MissingParts
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.Editing
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The outbox in batches: the first waiting edit of every entry goes out in one request, the next edit of an entry
 * in the following one; an older server without the route gets them one by one; an accepted edit whose row was
 * brought up to date reloads no list. Runs under pitest (core-data-sync).
 *
 * Counter-checks (each seen red):
 *   A  heads() not deduplicating by entry → red “the first edit of every entry goes out together” (both 3001 edits in
 *      the first batch)
 *   B  round() without take(MAX_BATCH) → red “a batch holds at most the server's limit” (51 items in one request)
 *   C  (26.12.2026) inOneBatch() without the row limit → red “long lists of missing parts …” (one request of all four)
 *
 * Counter-checks (not measured):
 *   sendAll ignoring sendBatch (always single) → red there (no batch recorded)
 *   `run.batch = run.batch && group.size == 1` struck (retrying the missing route every round) → red “an older server
 *      gets the edits one by one” (asked twice); a null from sendBatch not falling back → red there (nothing sent)
 *   accepted() ignoring adoptAccepted (always reloading) → red “an accepted edit whose row is up to date reloads nothing”
 *   a whole batch „later“ not ending the run → red “a batch that fails as a whole ends the run” (a second batch)
 */
class OutboxBatchTest {

    private val bench = OutboxBench()
    private val part = Editing.EditPart("3001", 5, QuantityChange(4), owner = null, base = "v1")

    @Test
    fun `the first edit of every entry goes out together, the next in the following request`() = runBlocking {
        bench.sender.batching = true
        bench.enqueue(part)
        bench.enqueue(part.copy(change = QuantityChange(5)), key = "k-3001-b")
        bench.enqueue(Editing.SetQuantity("10305-1", 1))
        assertEquals(ReconcileOutcome.DONE, bench.reconcile.send())
        assertEquals(listOf(listOf("3001", "10305-1")), bench.sender.batches)
        assertEquals("the last edit alone goes as a single request", listOf("3001", "10305-1", "3001"), bench.sender.sent.map { it.first })
        assertEquals(listOf("k-3001", "k-10305-1", "k-3001-b"), bench.sender.sent.map { it.second })
        assertTrue(bench.waiting().isEmpty())
    }

    @Test
    fun `an older server gets the edits one by one`() = runBlocking {
        bench.enqueue(part)
        bench.enqueue(part.copy(change = QuantityChange(5)), key = "k-3001-b")
        bench.enqueue(Editing.SetQuantity("10305-1", 1))
        assertEquals(ReconcileOutcome.DONE, bench.reconcile.send())
        assertEquals(emptyList<List<String>>(), bench.sender.batches)
        assertEquals(listOf("3001", "3001", "10305-1"), bench.sender.sent.map { it.first })
        assertEquals("the missing route is asked for once per run, not every round", 1, bench.sender.batchAsked)
    }

    @Test
    fun `a batch that fails as a whole ends the run`() = runBlocking {
        bench.sender.batching = true
        bench.enqueue(part)
        bench.enqueue(Editing.SetQuantity("10305-1", 1))
        bench.enqueue(Editing.SetQuantity("21330-1", 1))
        for (t in listOf("3001", "10305-1", "21330-1")) bench.sender.answer(t, SendOutcome.Later)
        assertEquals(ReconcileOutcome.LATER, bench.reconcile.send())
        assertEquals(1, bench.sender.batches.size)
        assertEquals(listOf(1, 1, 1), bench.waiting().map { it.attempts })
    }

    @Test
    fun `an accepted edit whose row is up to date reloads nothing`() = runBlocking {
        bench.sender.adoptsRows = true
        bench.enqueue(part)
        val events = async(start = CoroutineStart.UNDISPATCHED) {
            withTimeoutOrNull(300) { bench.reconcile.events.take(1).toList() }.orEmpty()
        }
        assertEquals(ReconcileOutcome.DONE, bench.reconcile.send())
        assertEquals(emptyList<ReconcileEvent>(), events.await())
        assertEquals(listOf("3001"), bench.sender.adoptedRows)
        bench.sender.adoptsRows = false
        bench.enqueue(Editing.SetQuantity("10305-1", 1))
        val reload = async(start = CoroutineStart.UNDISPATCHED) {
            withTimeoutOrNull(300) { bench.reconcile.events.take(1).toList() }.orEmpty()
        }
        bench.reconcile.send()
        assertEquals("a row not brought up to date reloads its list", listOf(ReconcileEvent.Sent(setOf(StockKind.SETS))), reload.await())
    }

    @Test
    fun `a batch holds at most the server's limit`() = runBlocking {
        bench.sender.batching = true
        repeat(Reconcile.MAX_BATCH + 1) { bench.enqueue(Editing.SetQuantity("s$it-1", 1)) }
        assertEquals(ReconcileOutcome.DONE, bench.reconcile.send())
        assertEquals(listOf(Reconcile.MAX_BATCH), bench.sender.batches.map { it.size })
        assertEquals(Reconcile.MAX_BATCH + 1, bench.sender.sent.size)
    }

    @Test
    fun `long lists of missing parts are spread over requests, one alone always goes`() = runBlocking {
        bench.sender.batching = true
        fun missing(set: String, rows: Int) = Editing.SetMissing(set, MissingParts((1..rows).associate { PartialKey("p$it", 1) to 1 }))
        bench.enqueue(missing("a-1", 2400))
        bench.enqueue(missing("b-1", 1500))
        bench.enqueue(Editing.SetQuantity("c-1", 1))
        bench.enqueue(missing("d-1", 600))
        assertEquals(ReconcileOutcome.DONE, bench.reconcile.send())
        assertEquals(listOf(listOf("b-1", "c-1")), bench.sender.batches)
        assertEquals(listOf("a-1", "b-1", "c-1", "d-1"), bench.sender.sent.map { it.first })
    }
}
