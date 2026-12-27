package ch.brickinventoryapp.datasync

import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.dataremote.testing.testSession
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.offline.testing.InMemoryRoom
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Outbox items written by an app that still spoke API v1 go out over v2 after the update:
 * the disk holds domain edits in the frozen form 1, the request arises only when sending.
 *
 * Counter-checks:
 *   A  `@POST("api/v2/sets")` in SetsApi back to `api/v1/sets` → red “the set goes to v2”
 *   B  in ServerSender the owner of DeleteWantedItem dropped → red “the deletion names …”
 *   C  (20.12.2026) ServerSender.sendBatch treating a 404 like any failure (all „later“) → red “items stored before
 *      the move …” (LATER instead of DONE): a server without the batch route must still get every item
 */
@RunWith(RobolectricTestRunner::class)
class OutboxAfterV2Test {

    private val room = InMemoryRoom(ApplicationProvider.getApplicationContext())
    private lateinit var server: MockWebServer

    @Before
    fun setUp() {
        server = MockWebServer()
        // A server without the batch route: the items go as single requests, whose paths this test checks.
        server.enqueue(TestApi.response("""{"success":false,"error":"Not found"}""", 404))
        repeat(3) { server.enqueue(TestApi.response("""{"success":true}""")) }
        server.start()
    }

    @After
    fun tearDown() {
        server.shutdown()
        room.close()
    }

    @Test
    fun `items stored before the move to v2 are sent over v2`() = runBlocking {
        // Exactly the text the v1 app left on the disk (InitialForm, version 1).
        room.addRawOutboxRow(
            "a",
            """{"type":"set_erfassen","anfrage":{"set_number":"10001-1","quantity":2,"condition":"U","owner_user_id":3}}""",
            1,
            "k1"
        )
        room.addRawOutboxRow("a", """{"type":"merkposten_loeschen","setNumber":"20001-1","zustand":"N","besitzer":3}""", 2, "k2")
        room.addRawOutboxRow(
            "a",
            """{"type":"teil_aendern","partNumber":"3001","colorId":5,"anfrage":{"quantity":4},"besitzer":3}""",
            3,
            "k3"
        )
        val api = TestApi.forTarget(server)
        // The rows' own clock: dated 1..3, they are minutes old, not decades (Reconcile holds items past the key's life).
        val store = testOfflineStore(room.stock, room.outbox, { "a" }, clock = { 60_000L })
        val sync = Reconcile(store, room.outbox, ServerSender(api, api, store, BrickJson, testSession))

        assertEquals(ReconcileOutcome.DONE, sync.send())

        val batch = server.takeRequest()
        assertEquals("POST /api/v2/outbox/batch", "${batch.method} ${batch.path}")
        val set = server.takeRequest()
        assertEquals("the set goes to v2", "POST /api/v2/sets", "${set.method} ${set.path}")
        val body = JSONObject(set.body.readUtf8())
        assertEquals("10001-1", body.getString("set_number"))
        assertEquals(2, body.getInt("quantity"))
        assertEquals("U", body.getString("condition"))
        assertEquals(3, body.getInt("owner_user_id"))
        assertEquals("k1", set.getHeader("Idempotency-Key"))
        val deletion = server.takeRequest()
        assertEquals(
            "the deletion names set, condition and owner in the v2 path",
            "DELETE /api/v2/wanted/20001-1/N?owner_user_id=3",
            "${deletion.method} ${deletion.path}"
        )
        val change = server.takeRequest()
        assertEquals("PUT /api/v2/parts/3001/5?owner=3", "${change.method} ${change.path}")
        assertEquals(4, JSONObject(change.body.readUtf8()).getInt("quantity"))
        assertEquals("nothing was discarded", emptyList<Any>(), room.outbox.discarded("a").first())
        assertEquals(0, room.outbox.count("a").first())
    }
}
