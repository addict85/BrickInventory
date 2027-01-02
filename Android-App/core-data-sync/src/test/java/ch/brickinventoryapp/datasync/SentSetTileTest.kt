package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.contract.SetResponse
import ch.brickinventoryapp.contract.testing.testSetItem
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.dataremote.testing.testSession
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * A set sent from the outbox carries the server's name and image right after the send, with the
 * edits still waiting laid over it (the direct add: NewSetTileTest in core-data).
 *
 * Counter-checks (seen red):
 *   D  Reconcile without the call of adoptCreated() after the send → red “a set sent from the outbox …”
 *      (only the bare local row „7820“, no server row)
 *   E  adoptOne() without laying the waiting edits over the row → red “a set sent from the outbox …”
 *      (quantity 1 instead of 3 while the +2 still waits)
 */
class SentSetTileTest {

    private val outbox = OutboxStorage()
    private val store = testOfflineStore(StorageInventory(), outbox, { "a" })

    private val server = MockWebServer().apply {
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                return when {
                    request.method == "PUT" -> TestApi.response("""{"success":false}""", 503)
                    path == "/api/v2/sets" -> TestApi.response(ADDED)
                    path == "/api/v2/sets/7820-1" -> TestApi.response(ROW)
                    else -> TestApi.response("""{"success":false,"error":"Not found"}""", 404)
                }
            }
        }
        start()
    }
    private val api = TestApi.forTarget(server)

    @After
    fun tearDown() { runCatching { server.shutdown() } }

    private fun tile(): SetView? = runBlocking { store.read(Slots.SETS)?.list?.singleOrNull { it.setNumber == "7820-1" } }

    @Test
    fun `a set sent from the outbox gets the server's tile right after the send`() = runBlocking {
        store.queue.buffer(Editing.RecordSet(EntryRequest(setNumber = "7820", quantity = 1)))
        // A later change of the same set waits behind an item the server cannot take yet.
        store.queue.buffer(Editing.SetQuantity("7820-1", 2))
        val sent = Reconcile(store, outbox, ServerSender(api, api, store, BrickJson, testSession)).send()
        assertEquals("the quantity change waits", ReconcileOutcome.LATER, sent)
        assertEquals(listOf("7820-1"), store.read(Slots.SETS)?.list?.map { it.setNumber })
        assertEquals("Mail Van", tile()?.name)
        assertEquals(IMAGE, tile()?.imageUrl)
        assertEquals("the waiting +2 lies over the server's row", 3, tile()?.quantity)
    }

    private companion object {
        const val IMAGE = "https://cdn.rebrickable.com/media/sets/7820-1.jpg"
        const val ADDED = """{"success":true,"action":"added","set_number":"7820-1","name":"Mail Van","supplement":"pending"}"""
        val ROW: String = BrickJson.encodeToString(
            SetResponse.serializer(),
            SetResponse(
                success = true,
                set = testSetItem(setNumber = "7820-1", name = "Mail Van", quantity = 1, imageUrl = IMAGE)
            )
        )
    }
}
