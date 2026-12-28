package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.datacollection.parts.testing.testMinifigsRepository
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.datacollection.testing.testSetsRepository
import ch.brickinventoryapp.datacollection.testing.testWantedRepository
import ch.brickinventoryapp.dataremote.testing.BrickApiService
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.dataremote.testing.completingConverter
import ch.brickinventoryapp.dataremote.testing.testSession
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.util.Collections

/**
 * Editing offline from start to end: repository, outbox and sender against
 * a test server that can drop the connection on request.
 *
 * Counter-checks:
 *   A  in the store's write (Fetch.kt) the branch for transient errors removed → red
 *      “without a connection the quantity goes into the outbox” (Ergebnis.Fehler instead of buffered)
 *   B  in the store's write (Fetch.kt) the check `store.waiting()` removed → red
 *      “if something waits, new things go behind it” (the second change went out directly)
 *   C  in ServerSender for SetQuantity `quantity = step` instead of `quantityDelta` →
 *      red “what is sent is the step”
 *   D  in OfflineStore.refreshPaged (Fetch.kt) the empty list taken over even on an
 *      error → red “without a connection the list stays in the store”
 *   (E–I measured)
 *   E  in the store's write (Fetch.kt) take a new key when buffering after the direct
 *      attempt (`buffer(editing)`) → red “… the same key”
 *   F  in PartsRepository.deletePart back to directly `safeCall` instead of `write` →
 *      red “deleted offline …” (Ergebnis.Fehler instead of buffered)
 *   G  in LocalApplication for DeletePart `filterNot` → `filter` → red “… disappears right away”
 *   H  in PartsRepository.updatePart no step → red “… as quantity and step”
 *   J  patch outbox-step-lost: Stueckaenderung.asRequest without quantity_delta → red, the same test
 *   I  in ServerSender on delete `classify` instead of `classifyDeletion` → red
 *      “an already deleted part …” (404 discarded and reported)
 *   K  (20.12.2026) ServerSender.sendBatch answering every item „later“ → red “parts, figures and wishlist items
 *      deleted offline …” (LATER instead of DONE): the test server takes batches as the real one does
 *   L  (20.12.2026) ServerSender.adoptAccepted not adopting an EditFigure's version → red “offline edits of a part
 *      and a figure …” (the figure's row keeps no version)
 */
class OfflineEditingTest {

    private class Server {
        @Volatile var offline = false

        /** The next request arrives, its answer is lost (a dead zone after sending). */
        @Volatile var responseLose = false
        val requests: MutableList<String> = Collections.synchronizedList(mutableListOf())

        /** Per request "METHOD path" → Idempotency-Key, null without one. */
        val key: MutableList<Pair<String, String?>> = Collections.synchronizedList(mutableListOf())
        val codes: MutableMap<String, Pair<Int, String>> = Collections.synchronizedMap(mutableMapOf())

        /** Per batch request the "METHOD path" of its items. */
        val batches: MutableList<List<String>> = Collections.synchronizedList(mutableListOf())
        val mock = MockWebServer().apply {
            dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    val path = request.path.orEmpty().substringBefore('?')
                    val body = request.body.readUtf8()
                    if (request.method == "POST" && path == "/api/v2/outbox/batch") return batch(body)
                    val (code, answer) = answer(request.method.orEmpty(), path, body, request.getHeader("Idempotency-Key"))
                    return TestApi.response(answer, code)
                }
            }
            start()
        }

        /** As the server does: every item is handled as the single request it stands for, with its own answer. */
        private fun batch(body: String): MockResponse {
            val items = Json.parseToJsonElement(body).jsonObject.getValue("items").jsonArray.map { it.jsonObject }
            batches += items.map { "${it.getValue("method").jsonPrimitive.content} ${it.getValue("path").jsonPrimitive.content}" }
            val results = items.map { item ->
                val key = item.getValue("key").jsonPrimitive.content
                val (code, answer) = answer(
                    item.getValue("method").jsonPrimitive.content,
                    item.getValue("path").jsonPrimitive.content.substringBefore('?'),
                    item["body"]?.toString().orEmpty(),
                    key
                )
                """{"key":"$key","status":$code,"body":$answer}"""
            }
            return TestApi.response("""{"success":true,"results":[${results.joinToString(",")}]}""")
        }

        private fun answer(method: String, path: String, body: String, idempotencyKey: String?): Pair<Int, String> {
            requests += "$method $path $body"
            key += "$method $path" to idempotencyKey
            codes["$method $path"]?.let { (c, r) -> return c to r }
            return 200 to when {
                method == "GET" && path == "/api/v2/sets" ->
                    """{"success":true,"count":1,"total":1,"themes":[],"sets":[{"set_number":"10001-1","name":"Haus","quantity":1}]}"""
                method == "GET" && path == "/api/v2/parts/manual" ->
                    """{"success":true,"parts":[{"part_number":"3001","color_id":5,"quantity":5,"user_id":7},
                       {"part_number":"3002","color_id":1,"quantity":1,"user_id":7}]}"""
                method == "GET" && path == "/api/v2/minifigs/manual" ->
                    """{"success":true,"figs":[{"fig_number":"sw0001","quantity":2,"user_id":7}]}"""
                method == "GET" && path == "/api/v2/wanted" ->
                    """{"success":true,"item":[{"set_number":"20001-1","condition":"N","user_id":7}]}"""
                else -> """{"success":true}"""
            }
        }
    }

    private val s = Server()
    private val cacheDir = File(System.getProperty("java.io.tmpdir"), "bim-offline-${System.nanoTime()}")

    /** The test keeps the outbox to inspect it; the store does not show it. */
    private val outbox = OutboxStorage()
    private val store = testOfflineStore(StorageInventory(), outbox, { "konto" })

    /** Without network: the connection never comes about in the first place, as in a dead zone. */
    private val api = retrofit2.Retrofit.Builder().baseUrl(s.mock.url("/"))
        .client(
            okhttp3.OkHttpClient.Builder().addInterceptor { chain ->
                if (s.offline) throw ConnectException("kein Netz")
                val response = chain.proceed(chain.request())
                if (s.responseLose) {
                    s.responseLose = false
                    response.close()
                    throw SocketTimeoutException("Antwort verloren")
                }
                response
            }.build()
        )
        .addConverterFactory(completingConverter())
        .build().create(BrickApiService::class.java)
    private val repo = testSetsRepository(api, store)
    private val wantedList = testWantedRepository(api, store)
    private val parts = testPartsRepository(api, store)
    private val figures = testMinifigsRepository(api, store)
    private val sync = Reconcile(store, outbox, ServerSender(api, api, store, BrickJson, testSession))

    @After
    fun tearDown() {
        s.mock.shutdown()
        cacheDir.deleteRecursively()
    }

    @Test
    fun `without a connection the quantity goes into the outbox and the step is sent`() = runBlocking {
        assertTrue(repo.refreshSets() is Outcome.Success)
        s.offline = true
        val r = repo.changeQuantityBy("10001-1", 1)
        assertTrue("Expected: saved offline, got $r", r is Outcome.Success && r.buffered)
        assertEquals(2, store.read(Slots.SETS)!!.list.single().quantity)
        assertEquals(listOf(Editing.SetQuantity("10001-1", 1)), outbox.all("konto").map { it.editing })

        assertEquals(ReconcileOutcome.LATER, sync.send())
        s.offline = false
        assertEquals(ReconcileOutcome.DONE, sync.send())
        assertEquals(listOf("PUT /api/v2/sets/10001-1 {\"quantity_delta\":1}"), s.requests.filter { it.startsWith("PUT") })
        assertEquals(0, outbox.all("konto").size)
    }

    @Test
    fun `without a connection the list stays in the store, including its state`() = runBlocking {
        repo.refreshSets()
        s.offline = true
        repo.changeQuantityBy("10001-1", 1)
        val r = repo.refreshSets()
        assertTrue("Expected: a transient error, got $r", r is Outcome.Failure && r.transient)
        val l = repo.observeSets().first()
        assertTrue("with the state of the last server response", l.state != null)
        assertEquals(2, l.list.single().quantity)
    }

    @Test
    fun `if something waits, new things go behind it`() = runBlocking {
        repo.refreshSets()
        s.offline = true
        repo.changeQuantityBy("10001-1", 1)
        s.offline = false
        // The server is back, but the outbox has not been sent yet:
        // a direct request overtook the first change.
        val r = repo.changeQuantityBy("10001-1", 1)
        assertTrue(r is Outcome.Success && r.buffered)
        assertEquals(emptyList<String>(), s.requests.filter { it.startsWith("PUT") })
        sync.send()
        assertEquals(2, s.requests.count { it.startsWith("PUT /api/v2/sets/10001-1") })
    }

    @Test
    fun `online a change goes directly and is also local`() = runBlocking {
        repo.refreshSets()
        val r = repo.changeQuantityBy("10001-1", 2)
        assertTrue(r is Outcome.Success && !r.buffered)
        assertEquals(1, s.requests.count { it.startsWith("PUT") })
        assertEquals(3, store.read(Slots.SETS)!!.list.single().quantity)
    }

    @Test
    fun `if the server rejects, it is discarded and reported`() = runBlocking {
        s.offline = true
        repo.addSet("99999-1")
        s.codes["POST /api/v2/sets"] = 404 to """{"success":false,"error":"Set unbekannt"}"""
        s.offline = false
        assertEquals(ReconcileOutcome.DONE, sync.send())
        val v = sync.discarded().first().single()
        assertEquals("99999-1", v.target)
        assertEquals("Set unbekannt", v.message)
        assertEquals(0, outbox.all("konto").size)
    }

    @Test
    fun `a direct attempt whose response is lost and its retry carry the same key`() = runBlocking {
        repo.refreshSets()
        s.responseLose = true
        val r = repo.changeQuantityBy("10001-1", 1)
        assertTrue("Expected: buffered after a lost response, got $r", r is Outcome.Success && r.buffered)
        assertEquals(ReconcileOutcome.DONE, sync.send())
        val puts = s.key.filter { it.first == "PUT /api/v2/sets/10001-1" }.map { it.second }
        assertEquals(2, puts.size)
        assertTrue("without key: $puts", !puts[0].isNullOrBlank())
        assertEquals("the server must be able to recognize the repetition", puts[0], puts[1])
    }

    @Test
    fun `parts, figures and wishlist items deleted offline disappear immediately and go out later with a key`() = runBlocking {
        parts.refreshParts()
        figures.refreshMinifigs()
        wantedList.refreshWanted()
        s.offline = true
        for (r in listOf(
            parts.deletePart("3001", 5, owner = 7),
            figures.deleteMinifig("sw0001", owner = 7),
            wantedList.deleteWantedItem("20001-1", Condition.NEW, 7)
        ))
            assertTrue("Expected: saved offline, got $r", r is Outcome.Success && r.buffered)
        assertEquals(
            "the deleted part disappears right away",
            listOf("3002"),
            store.read(Slots.MANUAL_PARTS)!!.list.map { it.partNumber }
        )
        assertEquals(emptyList<String>(), store.read(Slots.MANUAL_FIGURES)!!.list.map { it.figNumber })
        assertEquals(emptyList<String>(), store.read(Slots.WANTED_LIST)!!.list.map { it.setNumber })
        assertEquals(listOf("3002"), parts.observeManualParts().first().list.map { it.partNumber })

        s.offline = false
        assertEquals(ReconcileOutcome.DONE, sync.send())
        val deleted = s.key.filter { it.first.startsWith("DELETE") }
        assertEquals(
            listOf("DELETE /api/v2/parts/3001/5", "DELETE /api/v2/minifigs/sw0001", "DELETE /api/v2/wanted/20001-1/N"),
            deleted.map { it.first }
        )
        assertTrue("each with its own key: $deleted", deleted.mapNotNull { it.second }.toSet().size == 3)
        assertEquals(0, outbox.all("konto").size)
    }

    @Test
    fun `an already deleted part counts as deleted when sending and is not reported as discarded`() = runBlocking {
        parts.refreshParts()
        s.offline = true
        parts.deletePart("3001", 5)
        s.codes["DELETE /api/v2/parts/3001/5"] = 404 to """{"success":false,"error":"Teil nicht gefunden"}"""
        s.offline = false
        assertEquals(ReconcileOutcome.DONE, sync.send())
        assertEquals(emptyList<String>(), sync.discarded().first().map { it.target })
        assertEquals(0, outbox.all("konto").size)
    }

    @Test
    fun `a quantity change on part and figure travels as quantity and step`() = runBlocking {
        parts.refreshParts()
        figures.refreshMinifigs()
        assertTrue(parts.updatePart("3001", 5, quantity = 7, unitPrice = null) is Outcome.Success)
        assertTrue(figures.updateMinifig("sw0001", quantity = 1, unitPrice = null) is Outcome.Success)
        val part = s.requests.single { it.startsWith("PUT /api/v2/parts/3001/5") }
        assertTrue(part, "\"quantity\":7" in part && "\"quantity_delta\":2" in part)
        val figure = s.requests.single { it.startsWith("PUT /api/v2/minifigs/sw0001") }
        assertTrue(figure, "\"quantity\":1" in figure && "\"quantity_delta\":-1" in figure)
        assertEquals(
            "the local list shows the new quantity",
            7,
            store.read(Slots.MANUAL_PARTS)!!.list.first { it.partNumber == "3001" }.quantity
        )
    }

    @Test
    fun `offline edits of a part and a figure go out in one batch and take over the server's versions`() = runBlocking {
        parts.refreshParts()
        figures.refreshMinifigs()
        s.offline = true
        assertTrue(parts.updatePart("3001", 5, quantity = 7, unitPrice = null).let { it is Outcome.Success && it.buffered })
        assertTrue(figures.updateMinifig("sw0001", quantity = 1, unitPrice = null).let { it is Outcome.Success && it.buffered })
        s.codes["PUT /api/v2/parts/3001/5"] = 200 to """{"success":true,"version":"p2"}"""
        s.codes["PUT /api/v2/minifigs/sw0001"] = 200 to """{"success":true,"version":"f2"}"""
        s.offline = false

        assertEquals(ReconcileOutcome.DONE, sync.send())

        assertEquals(listOf(listOf("PUT /api/v2/parts/3001/5", "PUT /api/v2/minifigs/sw0001")), s.batches)
        assertEquals("p2", store.read(Slots.MANUAL_PARTS)!!.list.first { it.partNumber == "3001" }.version)
        assertEquals("the figure's row takes over its version", "f2", store.read(Slots.MANUAL_FIGURES)!!.list.single().version)
        assertEquals(0, outbox.all("konto").size)
    }
}
