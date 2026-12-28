package ch.brickinventoryapp.datasync

import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.contract.ManualPartsResponse
import ch.brickinventoryapp.contract.PartEditConflict
import ch.brickinventoryapp.contract.testing.testPartValuationItem
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.dataremote.testing.testSession
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.testing.InMemoryRoom
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Optimistic concurrency of the outbox against the real Room store and a test server: an offline edit
 * names the version it was made on (If-Match), a 409 edit_conflict is held with the server's state instead
 * of being dropped, and the user's decision queues it again or gives it up.
 *
 * Counter-checks (each alone, reverted):
 *   A  in PartsRepositoryImpl.updatePart `row?.version` → `null` → red “an offline edit names the version …”
 *      (no If-Match on the first request)
 *   B  `followers(p, e.version)` → `null` in Reconcile.sendAll → red “an offline edit names …” (the second edit
 *      still names "7" and would collide with the device's own first edit)
 *   C  the `is SendOutcome.Conflict` branch holds nothing (only removes) → red “a conflict is held …” and
 *      “discarding a held edit …”
 *   D  in OutboxQueue.resend `rebased(item.server?.version)` → `item.editing` → red “a conflict is held …”
 *      (the renewed attempt names the stale "7" instead of the server's "12")
 *   E  `RETRYABLE` empty → red “a refusal that may pass later …” (the 403 is only reported)
 *   F  in directWithPrecondition (Precondition.kt) nothing held and no reload → red “a direct edit that meets
 *      a conflict …” (no held edit, the list keeps "7")
 *   G  `adoptVersion(…)` struck in PartsRepositoryImpl.updatePart → red “a direct edit adopts …” (the second
 *      edit names "7" again)
 */
@RunWith(RobolectricTestRunner::class)
class OutboxConflictTest {

    private val room = InMemoryRoom(ApplicationProvider.getApplicationContext())
    private val server = MockWebServer().apply { start() }
    private val api = TestApi.forTarget(server)
    private val store = testOfflineStore(room.stock, room.outbox, { "a" })
    private val sync = Reconcile(store, room.outbox, ServerSender(api, api, store, BrickJson, testSession))

    @After
    fun tearDown() {
        server.shutdown()
        room.close()
    }

    private suspend fun aPartOnVersion7() = store.adopt(
        Slots.MANUAL_PARTS,
        listOf(
            ManualPartView(
                partNumber = "3001",
                colorId = 5,
                quantity = 3,
                unitPrice = Money.from(1.5),
                condition = Condition.NEW,
                version = "7"
            )
        )
    )

    /**
     * The next run meets a server without the batch route and sends one by one, as these checks of single requests
     * expect; the batch itself has its own tests (OutboxBatchTest, OfflineEditingTest).
     */
    private fun withoutBatchRoute() = server.enqueue(TestApi.response("""{"success":false,"error":"Not found"}""", 404))

    /** Something already waits, so the repository queues instead of trying directly — as without network. */
    private suspend fun offline() = store.queue.buffer(Editing.SetQuantity("1-1", 1))

    @Test
    fun `an offline edit names the version it was made on, the next one the version after the first`() = runBlocking {
        aPartOnVersion7()
        offline()
        val parts = testPartsRepository(api, store)
        parts.updatePart("3001", 5, 4, Money.from(1.5), Condition.NEW, null)
        parts.updatePart("3001", 5, 5, Money.from(2.0), Condition.NEW, null)
        withoutBatchRoute()
        server.enqueue(TestApi.response("""{"success":true,"quantity":2}"""))
        // The accepted quantity fetches the set's tile; without one its list reloads, as before.
        server.enqueue(TestApi.response("""{"success":false,"error":"Not found"}""", 404))
        server.enqueue(TestApi.response("""{"success":true,"quantity":4,"version":"9"}"""))
        server.enqueue(TestApi.response("""{"success":true,"quantity":5,"version":"10"}"""))

        assertEquals(ReconcileOutcome.DONE, sync.send())

        assertEquals(
            listOf("POST /api/v2/outbox/batch", "PUT /api/v2/sets/1-1", "GET /api/v2/sets/1-1"),
            List(3) { server.takeRequest().let { "${it.method} ${it.path}" } }
        )
        val first = server.takeRequest()
        assertEquals("PUT /api/v2/parts/3001/5", "${first.method} ${first.path}")
        assertEquals("\"7\"", first.getHeader("If-Match"))
        val second = server.takeRequest()
        assertEquals("the device's own first edit is no change from elsewhere", "\"9\"", second.getHeader("If-Match"))
    }

    @Test
    fun `a conflict is held with the server's state, and applying anyway queues it on the server's version`() = runBlocking {
        aPartOnVersion7()
        store.queue.buffer(
            Editing.EditPart(
                "3001",
                5,
                QuantityChange(
                    quantity = 3,
                    step = 0,
                    unitPrice = Money.from(2.0),
                    condition = Condition.NEW
                ),
                null,
                base = "7"
            ),
            key = "k-old"
        )
        val now = testPartValuationItem(
            partNumber = "3001",
            colorId = 5,
            quantity = 3,
            unitPrice = 5.0,
            condition = Condition.NEW,
            version = "12"
        )
        server.enqueue(
            TestApi.response(
                BrickJson.encodeToString(
                    PartEditConflict.serializer(),
                    PartEditConflict(success = false, error = "anderswo geändert", code = "edit_conflict", current = now)
                ),
                409
            )
        )

        assertEquals(ReconcileOutcome.DONE, sync.send())

        assertEquals("nothing waits any more", 0, room.outbox.count("a").first())
        assertEquals("a conflict is no refusal hint", emptyList<Any>(), room.outbox.discarded("a").first())
        val held = sync.held().first().single()
        assertTrue(held.conflict)
        assertEquals(EntryValues(quantity = 3, unitPrice = Money.from(5.0), condition = Condition.NEW, version = "12"), held.server)
        assertEquals(EntryValues(quantity = 3, unitPrice = Money.from(2.0), condition = Condition.NEW), held.mine)

        assertTrue(sync.resend(held.id))
        assertEquals(emptyList<Any>(), sync.held().first())
        val again = room.outbox.first("a")!!
        assertEquals("12", again.editing.base)
        assertNotEquals("a new key: the old one would only replay the 409", "k-old", again.key)
        server.takeRequest()
        server.enqueue(TestApi.response("""{"success":true,"quantity":3,"version":"13"}"""))
        assertEquals(ReconcileOutcome.DONE, sync.send())
        val sent = server.takeRequest()
        assertEquals("\"12\"", sent.getHeader("If-Match"))
        assertEquals(2.0, JSONObject(sent.body.readUtf8()).getDouble("unit_price"), 0.0)
    }

    @Test
    fun `discarding a held edit keeps the server's state and sends nothing`() = runBlocking {
        aPartOnVersion7()
        store.queue.buffer(Editing.DeletePart("3001", 5, null, base = "7"))
        server.enqueue(TestApi.response("""{"success":false,"error":"x","code":"edit_conflict","current":null}""", 409))
        assertEquals(ReconcileOutcome.DONE, sync.send())
        val held = sync.held().first().single()
        assertEquals(EntryValues(deleted = true), held.mine)

        assertTrue(sync.dropHeld(held.id))
        assertEquals(emptyList<Any>(), sync.held().first())
        assertEquals(0, room.outbox.count("a").first())
        assertEquals(1, server.requestCount)
    }

    @Test
    fun `a refusal that may pass later can be tried again, one that cannot is only reported`() = runBlocking {
        store.queue.buffer(Editing.DeletePart("3001", 5, null))
        store.queue.buffer(Editing.DeletePart("3002", 5, null))
        withoutBatchRoute()
        server.enqueue(TestApi.response("""{"success":false,"error":"keine Berechtigung","code":"forbidden"}""", 403))
        server.enqueue(TestApi.response("""{"success":false,"error":"ungültig","code":"input_invalid"}""", 400))

        assertEquals(ReconcileOutcome.DONE, sync.send())

        assertEquals("both are reported", 2, room.outbox.discarded("a").first().size)
        val held = sync.held().first().single()
        assertEquals("3001", held.target)
        assertEquals(403, held.httpCode)
        assertTrue(sync.resend(held.id))
        assertEquals(Editing.DeletePart("3001", 5, null), room.outbox.first("a")!!.editing)
    }

    @Test
    fun `a direct edit that meets a conflict is held like one from the outbox, and the list shows the server`() = runBlocking {
        aPartOnVersion7()
        val now = testPartValuationItem(
            partNumber = "3001",
            colorId = 5,
            quantity = 3,
            unitPrice = 5.0,
            condition = Condition.NEW,
            version = "12"
        )
        server.enqueue(
            TestApi.response(
                BrickJson.encodeToString(
                    PartEditConflict.serializer(),
                    PartEditConflict(success = false, error = "anderswo geändert", code = "edit_conflict", current = now)
                ),
                409
            )
        )
        server.enqueue(
            TestApi.response(
                BrickJson.encodeToString(
                    ManualPartsResponse.serializer(),
                    ManualPartsResponse(success = true, total = 1, page = 1, pageSize = 0, parts = listOf(now))
                )
            )
        )

        val r = testPartsRepository(api, store).updatePart("3001", 5, 3, Money.from(2.0), Condition.NEW, null)

        assertEquals(ErrorCode.EDIT_CONFLICT, (r as Outcome.Failure).code)
        assertEquals("\"7\"", server.takeRequest().getHeader("If-Match"))
        val held = sync.held().first().single()
        assertTrue(held.conflict)
        assertEquals("12", held.server?.version)
        val row = store.read(Slots.MANUAL_PARTS)!!.list.single()
        assertEquals("the list shows the server's state", "12" to Money.from(5.0), row.version to row.unitPrice)
        assertEquals("nothing went into the outbox", 0, room.outbox.count("a").first())

        assertTrue("applying anyway goes the outbox way", sync.resend(held.id))
        assertEquals("12", room.outbox.first("a")!!.editing.base)
    }

    @Test
    fun `a direct edit adopts the version it answers with, so the next one does not collide with it`() = runBlocking {
        aPartOnVersion7()
        server.enqueue(TestApi.response("""{"success":true,"quantity":4,"version":"9"}"""))
        server.enqueue(TestApi.response("""{"success":true,"quantity":4,"version":"10"}"""))
        val parts = testPartsRepository(api, store)

        assertTrue(parts.updatePart("3001", 5, 4, Money.from(1.5), Condition.NEW, null) is Outcome.Success)
        assertTrue(parts.updatePart("3001", 5, 4, Money.from(2.0), Condition.NEW, null) is Outcome.Success)

        assertEquals("\"7\"", server.takeRequest().getHeader("If-Match"))
        assertEquals("\"9\"", server.takeRequest().getHeader("If-Match"))
        assertEquals("10", store.read(Slots.MANUAL_PARTS)!!.list.single().version)
    }
}
