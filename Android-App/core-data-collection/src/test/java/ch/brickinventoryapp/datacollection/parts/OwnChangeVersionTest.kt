package ch.brickinventoryapp.datacollection.parts

import ch.brickinventoryapp.datacollection.parts.testing.testMinifigsRepository
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * A change made online moves the entry's version on the server without naming it in the answer (location, color,
 * added pieces). The next edit must carry the new one, or the person meets „changed elsewhere“ over their own change.
 * The server here counts one version for parts and figures alike and refuses every other If-Match, as the real one.
 *
 * Counter-checks:
 *   A  caughtUp() without `reload?.invoke()` → red “the next edit names the version …” (no If-Match at all)
 *   B  LocationRenamed leaving a figure's version → red “a figure kept in a renamed location …” (held as a conflict)
 *   C  partRecorded() adding to every row of the part → red “pieces added offline …”
 *   D  adoptSent() without the reload for a new entry → red “pieces added to an entry …”
 */
class OwnChangeVersionTest {

    private var version = 1
    private var quantity = 3
    private var color = 5
    private val ifMatch = mutableListOf<String?>()

    private val server = MockWebServer().apply {
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = answer(request)
        }
        start()
    }
    private val api = TestApi.forTarget(server)
    private val outbox = OutboxStorage()
    private val store = testOfflineStore(StorageInventory(), outbox, { "a" })
    private val parts = testPartsRepository(api, store)
    private val figures = testMinifigsRepository(api, store)

    @Synchronized
    private fun answer(request: RecordedRequest): MockResponse {
        val path = request.path.orEmpty().substringBefore('?')
        val row = """"quantity":$quantity,"user_id":7,"storage":"Regal","version":"$version""""
        return when {
            request.method == "GET" && path == "/api/v2/parts/manual" -> TestApi.response(
                """{"success":true,"parts":[{"part_number":"3001","color_id":$color,$row},""" +
                    """{"part_number":"3001","color_id":$color,"quantity":20,"user_id":8,"storage":"Regal","version":"1"}]}"""
            )
            request.method == "GET" && path == "/api/v2/minifigs/manual" ->
                TestApi.response("""{"success":true,"figs":[{"fig_number":"sw0001",$row}]}""")
            request.method == "GET" -> TestApi.response("""{"success":true}""")
            request.method != "POST" && request.getHeader("If-Match").also { ifMatch += it }.let { it != null && it != "\"$version\"" } ->
                TestApi.response("""{"success":false,"error":"anderswo geändert","code":"edit_conflict"}""", 409)
            else -> {
                version++
                if (request.method == "POST") quantity += 2
                if (path.endsWith("/color")) color = 1
                val location = """"storage":"Regal","location":{"id":4,"user_id":7,"name":"Regal"}"""
                TestApi.response("""{"success":true,"action":"updated","part_number":"3001","fig_number":"sw0001",$location}""")
            }
        }
    }

    @Before
    fun setUp() = runBlocking {
        assertTrue(parts.refreshManualParts() is Outcome.Success)
        assertTrue(figures.refreshMinifigs() is Outcome.Success)
    }

    @After
    fun tearDown() = server.shutdown()

    private suspend fun assertNoConflict(what: String, r: Outcome<Unit>) {
        assertTrue("$what: $r", r is Outcome.Success)
        assertEquals("$what: nothing held", emptyList<Any>(), outbox.held("a").first())
    }

    @Test
    fun `the next edit names the version after a location, a color or a new name`() = runBlocking {
        parts.setPartStorage("3001", 5, "Regal")
        assertNoConflict("location of a part", parts.updatePart("3001", 5, 4, 7))
        parts.setPartColor("3001", 5, 1, "White", "FFFFFF", 7)
        assertNoConflict("color", parts.updatePart("3001", 1, 5, 7))
        figures.setFigStorage("sw0001", "Regal")
        assertNoConflict("location of a figure", figures.updateMinifig("sw0001", 4, 7))
        parts.renameLocation(4, "Regal", "Kiste")
        assertNoConflict("new name", parts.deletePart("3001", 1, 7))
        // Location and color go without If-Match; each edit after them names what the server counts by then.
        assertEquals(listOf(null, "\"2\"", null, "\"4\"", null, "\"6\"", null, "\"8\""), ifMatch)
    }

    @Test
    fun `a figure kept in a renamed location can be changed`() = runBlocking {
        parts.renameLocation(4, "Regal", "Kiste")
        assertNoConflict("new name, figure", figures.deleteMinifig("sw0001", 7))
    }

    @Test
    fun `pieces added to an entry leave the next edit without a conflict`() = runBlocking {
        parts.addPart("3001", 5, quantity = 2, ownerUserId = 7)
        assertNoConflict("part", parts.updatePart("3001", 5, 4, 7))
        assertEquals("the version after the addition", listOf<String?>("\"2\""), ifMatch)
        assertTrue(figures.refreshMinifigs() is Outcome.Success)
        figures.addMinifig("sw0001", quantity = 2, ownerUserId = 7)
        assertNoConflict("figure", figures.updateMinifig("sw0001", 4, 7))
    }

    @Test
    fun `pieces added offline count for their owner alone`() = runBlocking {
        store.queue.buffer(Editing.SetQuantity("1-1", 1))
        assertTrue((parts.addPart("3001", 5, quantity = 2, ownerUserId = 8) as Outcome.Success).buffered)
        val rows = store.read(Slots.MANUAL_PARTS)!!.list
        assertEquals(listOf(3 to "1", 22 to null), rows.map { it.quantity to it.version })
    }
}
