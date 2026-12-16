package ch.brickinventoryapp.data

import ch.brickinventoryapp.contract.SetResponse
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.testSetItem
import ch.brickinventoryapp.data.collection.SetsRepositoryImpl
import ch.brickinventoryapp.data.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.data.local.Reconcile
import ch.brickinventoryapp.data.local.ReconcileOutcome
import ch.brickinventoryapp.data.local.ServerSender
import ch.brickinventoryapp.data.stream.CreateWithStore
import ch.brickinventoryapp.data.stream.SetCreateSseClient
import ch.brickinventoryapp.data.testing.TestApi
import ch.brickinventoryapp.dataapi.collection.SetCreateStep
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import java.util.Collections

/**
 * A new set's tile carries the server's name and image as soon as the add answers, not only
 * after the whole gallery has been reloaded (seconds with a large collection).
 *
 * Counter-checks (measured 30.11.2026, JUnit):
 *   A  in SetsRepositoryImpl.addSet the galleryRow() fetch removed → red “the plain add …”
 *      (name null instead of „Mail Van“)
 *   B  in CreateWithStore always the bare RecordSet again → red “the streamed add …”
 *      (name null when Done arrives)
 *   C  adoptGalleryRow() without the area comparison → red “a row fetched while the account …”
 *   D  (stage 6f) Reconcile without the call of adoptCreated() after the send → red “a set sent from
 *      the outbox …” (only the bare local row „7820“, no server row)
 *   E  adoptOne() without laying the waiting edits over the row → red “a set sent from the
 *      outbox …” (quantity 1 instead of 3 while the +2 still waits)
 */
class NewSetTileTest {

    @Volatile private var area: String? = "a"
    private val outbox = OutboxStorage()
    private val store = testOfflineStore(StorageInventory(), outbox, { area })
    private val requests: MutableList<String> = Collections.synchronizedList(mutableListOf())

    /** Without the row the GET answers 404, as for a set the server does not show. */
    @Volatile private var rowKnown = true

    private val server = MockWebServer().apply {
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                requests += "${request.method} $path"
                return when {
                    request.method == "PUT" -> TestApi.response("""{"success":false}""", 503)
                    path == "/api/v2/sets" -> TestApi.response(ADDED)
                    path == "/api/v2/sets/add-stream" -> MockResponse().setHeader("Content-Type", "text/event-stream")
                        .setBody(
                            "data: {\"step\":\"meta\",\"set\":\"7820-1\"}\n\ndata: {\"step\":\"done\",$ADDED_FIELDS," +
                                "\"supplement\":\"done\"}\n\n"
                        )
                    path == "/api/v2/sets/7820-1" && rowKnown -> TestApi.response(ROW)
                    else -> TestApi.response("""{"success":false}""", 404)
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
    fun `the plain add puts the server's tile into the store`() = runBlocking {
        SetsRepositoryImpl(api, store, RetryPolicy.ONCE).addSet("7820-1")
        val t = tile()
        assertEquals("Mail Van", t?.name)
        assertEquals(IMAGE, t?.imageUrl)
        assertEquals("the server's quantity, not the local one added on top", 1, t?.quantity)
    }

    @Test
    fun `the streamed add has the server's tile in the store when Done arrives`() = runBlocking {
        val creator = CreateWithStore(SetCreateSseClient(TestApi.redirected(server), Dispatchers.IO, BrickJson), store, api)
        var atDone: SetView? = null
        withTimeout(5_000) {
            creator.create("7820", 1, null, null, null, null).collect { if (it is SetCreateStep.Done) atDone = tile() }
        }
        assertEquals("Mail Van", atDone?.name)
        assertEquals(IMAGE, atDone?.imageUrl)
    }

    @Test
    fun `without the server's row the set still shows with its number`() = runBlocking {
        rowKnown = false
        SetsRepositoryImpl(api, store, RetryPolicy.ONCE).addSet("7820-1")
        assertNotNull(tile())
        assertEquals(listOf("POST /api/v2/sets", "GET /api/v2/sets/7820-1"), requests.toList())
    }

    @Test
    fun `a row fetched while the account changes stays out of the new store`() = runBlocking {
        val inner = server.dispatcher
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (request.path == "/api/v2/sets/7820-1") {
                    area = "b"
                    runBlocking { store.adopt(Slots.SETS, listOf(testSetItem(setNumber = "10001-1", quantity = 1).asView())) }
                }
                return inner.dispatch(request)
            }
        }
        SetsRepositoryImpl(api, store, RetryPolicy.ONCE).addSet("7820-1")
        assertEquals(
            "the new account's gallery stays",
            listOf("10001-1"),
            store.read(Slots.SETS)?.list?.map { it.setNumber }
        )
    }

    @Test
    fun `a set sent from the outbox gets the server's tile right after the send`() = runBlocking {
        store.queue.buffer(Editing.RecordSet(EntryRequest(setNumber = "7820", quantity = 1)))
        // A later change of the same set waits behind an item the server cannot take yet.
        store.queue.buffer(Editing.SetQuantity("7820-1", 2))
        val sent = Reconcile(store, outbox, ServerSender(api, api, api, store, BrickJson)).send()
        assertEquals("the quantity change waits", ReconcileOutcome.LATER, sent)
        assertEquals(listOf("7820-1"), store.read(Slots.SETS)?.list?.map { it.setNumber })
        assertEquals("Mail Van", tile()?.name)
        assertEquals(IMAGE, tile()?.imageUrl)
        assertEquals("the waiting +2 lies over the server's row", 3, tile()?.quantity)
    }

    private companion object {
        const val IMAGE = "https://cdn.rebrickable.com/media/sets/7820-1.jpg"
        const val ADDED_FIELDS = """"success":true,"action":"added","set_number":"7820-1","name":"Mail Van""""
        const val ADDED = """{$ADDED_FIELDS,"supplement":"pending"}"""
        val ROW: String = BrickJson.encodeToString(
            SetResponse.serializer(),
            SetResponse(
                success = true,
                set = testSetItem(setNumber = "7820-1", name = "Mail Van", quantity = 1, imageUrl = IMAGE)
            )
        )
    }
}
