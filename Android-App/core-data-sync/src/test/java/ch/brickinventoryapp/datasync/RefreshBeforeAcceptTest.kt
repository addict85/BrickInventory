package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.data.repository.refreshList
import ch.brickinventoryapp.dataapi.stock.ReconcileEvent
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.dataremote.testing.testSession
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.PartEntry
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * A refresh that falls between the server booking a waiting edit and the app processing the answer: the list from the
 * server already holds the edit, which still waits. It must not be counted twice, and „unchanged“ (the stored tag)
 * must not keep a wrong count alive.
 *
 * Counter-checks (each seen red in the test it names):
 *   A  Domain.overlay applying whatever the row's version → “a step already in the server's row …” (5 instead of 4)
 *   B  in Reconcile.answered `affected += p.editing.kind` instead of store.unconfirmed → “a new part …” (the tag stays)
 *   C  ServerSender.adoptAccepted taking the new version over through adoptOne → “the version of an accepted edit …”
 *      (6 instead of 5: the edit still waiting is laid over the row a second time)
 *   D  Reconcile accepting outside OfflineStore.accepted → “a list fetched before …” (3 instead of 4)
 */
class RefreshBeforeAcceptTest {

    private val outbox = OutboxStorage()
    private val store = testOfflineStore(StorageInventory(), outbox, { "a" }, clock = { 60_000L })
    private var answer: suspend () -> MockResponse = { error("no request expected") }
    private val server = MockWebServer().apply {
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse =
                if (request.path.orEmpty().contains("/outbox/batch")) {
                    TestApi.response("""{"success":false,"error":"Not found"}""", 404)
                } else {
                    runBlocking { answer() }
                }
        }
        start()
    }
    private val api = TestApi.forTarget(server)
    private val sync = Reconcile(store, outbox, ServerSender(api, api, store, BrickJson, testSession))
    private val edit = Editing.EditPart("3001", 5, QuantityChange(quantity = 4, step = 1), owner = null, base = "1")

    @After
    fun tearDown() = server.shutdown()

    private fun part(quantity: Int, version: String) =
        ManualPartView(partNumber = "3001", colorId = 5, quantity = quantity, version = version)

    private suspend fun shown() = store.read(Slots.MANUAL_PARTS)!!.list.map { it.quantity to it.version }

    @Test
    fun `a step already in the server's row is not applied to it again`() = runBlocking {
        store.adopt(Slots.MANUAL_PARTS, listOf(part(3, "1")), tags = listOf("\"t1\""))
        store.queue.buffer(edit)
        answer = {
            store.adopt(Slots.MANUAL_PARTS, listOf(part(4, "2")), tags = listOf("\"t2\""))
            assertEquals(listOf(4 to "2"), shown())
            TestApi.response("""{"success":true,"version":"2"}""")
        }

        assertEquals(ReconcileOutcome.DONE, sync.send())

        assertEquals(listOf(4 to "2"), shown())
    }

    @Test
    fun `a new part the refresh already held is fetched whole after it is accepted`() = runBlocking {
        store.adopt(Slots.MANUAL_PARTS, emptyList(), tags = listOf("\"t1\""))
        store.queue.buffer(Editing.RecordPart(PartEntry(number = "3001", colorId = 5, quantity = 2)))
        answer = {
            store.adopt(Slots.MANUAL_PARTS, listOf(part(2, "1")), tags = listOf("\"t2\""))
            TestApi.response("""{"success":true,"action":"added","part_number":"3001"}""")
        }
        val event = async(start = CoroutineStart.UNDISPATCHED) { sync.events.first() }

        assertEquals(ReconcileOutcome.DONE, sync.send())

        assertEquals("the list is asked for", ReconcileEvent.Sent(setOf(StockKind.MANUAL_PARTS)), event.await())
        assertNull("and without the tag that would answer „unchanged“", store.tags.of(Slots.MANUAL_PARTS, "a"))
    }

    @Test
    fun `the version of an accepted edit does not lay the edits still waiting over the row again`() = runBlocking {
        store.adopt(Slots.MANUAL_PARTS, listOf(part(3, "1")))
        store.queue.buffer(edit)
        store.queue.buffer(edit.copy(change = QuantityChange(quantity = 5, step = 1)))
        var requests = 0
        answer = { if (requests++ == 0) TestApi.response("""{"success":true,"version":"2"}""") else TestApi.response("{}", 503) }

        assertEquals(ReconcileOutcome.LATER, sync.send())

        assertEquals(listOf(5 to "2"), shown())
    }

    @Test
    fun `a list fetched before the server had the edit is fetched again, not stored`() = runBlocking {
        store.adopt(Slots.MANUAL_PARTS, listOf(part(3, "1")))
        store.queue.buffer(edit)
        // Without a version, as for a set's quantity: with one, writing it into the row would count as the write too.
        answer = { TestApi.response("""{"success":true}""") }
        var fetches = 0

        store.refreshList(Slots.MANUAL_PARTS) {
            val page = listOf(if (fetches++ == 0) part(3, "1") else part(4, "2"))
            // The edit goes out and is accepted while this list is on its way; nothing waits any more when it lands.
            if (fetches == 1) assertEquals(ReconcileOutcome.DONE, sync.send())
            Outcome.Success(page)
        }

        assertEquals(listOf(4 to "2"), shown())
        assertEquals(2, fetches)
    }
}
