package ch.brickinventoryapp.datacollection

import ch.brickinventoryapp.contract.PartEditConflict
import ch.brickinventoryapp.contract.testing.testPartValuationItem
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.datacollection.testing.testSetsRepository
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Collections
import java.util.concurrent.TimeUnit

/**
 * Two writes started at once take turns (OfflineStore.serialized): the second reads its base row and checks the
 * outbox only after the first has finished, so it neither collides with the device's own first edit nor overtakes
 * an edit whose direct attempt ends in the outbox.
 *
 * Counter-checks (seen red, each in the test it names):
 *   A  in OfflineStore.serialized `writeLock.withLock { … }` → plain `block()` → red in both tests (the second edit
 *      sends If-Match "7" and is held as a conflict; the quantity goes out directly and meets a 404)
 */
class DirectWriteOrderTest {

    private val ifMatch: MutableList<String?> = Collections.synchronizedList(mutableListOf())
    private val server = MockWebServer().apply {
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty().substringBefore('?')
                return when {
                    request.method == "PUT" && path == "/api/v2/parts/3001/5" -> part(request.getHeader("If-Match"))
                    // The set's first attempt gets no answer: a timeout, so the edit goes into the outbox.
                    request.method == "POST" && path == "/api/v2/sets" -> MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE)
                    else -> TestApi.response("""{"success":false,"error":"gibt es nicht","code":"not_found"}""", 404)
                }
            }
        }
        start()
    }
    private val api = TestApi.forTarget(server)
    private val outbox = OutboxStorage()
    private val store = testOfflineStore(StorageInventory(), outbox, { "a" })

    @After
    fun tearDown() = server.shutdown()

    private var version = 7

    /** The part's server version moves on with every accepted edit; the first answer is slow. An older one collides. */
    @Synchronized
    private fun part(sent: String?): MockResponse {
        ifMatch += sent
        if (sent != "\"$version\"") {
            val conflict = PartEditConflict(
                success = false,
                error = "anderswo geändert",
                code = "edit_conflict",
                current = testPartValuationItem(partNumber = "3001", colorId = 5, version = "$version")
            )
            return TestApi.response(BrickJson.encodeToString(PartEditConflict.serializer(), conflict), 409)
        }
        version++
        val r = TestApi.response("""{"success":true,"quantity":4,"version":"$version"}""")
        return if (version == 8) r.setBodyDelay(300, TimeUnit.MILLISECONDS) else r
    }

    @Test
    fun `two edits of the same part at once arrive in turn, the second on the first one's version`() = runBlocking {
        store.adopt(
            Slots.MANUAL_PARTS,
            listOf(ManualPartView(partNumber = "3001", colorId = 5, quantity = 3, condition = Condition.NEW, version = "7"))
        )
        val parts = testPartsRepository(api, store)

        val first = async { parts.updatePart("3001", 5, 4, Money.from(1.5), Condition.NEW, null) }
        val second = async { parts.updatePart("3001", 5, 5, Money.from(1.5), Condition.NEW, null) }

        assertTrue(first.await() is Outcome.Success)
        assertTrue("the second is no conflict against the device's own first edit", second.await() is Outcome.Success)
        assertEquals(listOf("\"7\"", "\"8\""), ifMatch.toList())
        assertEquals("nothing held", emptyList<Any>(), outbox.held("a").first())
        assertEquals("9", store.read(Slots.MANUAL_PARTS)!!.list.single().version)
    }

    @Test
    fun `a write started while an earlier direct attempt ends in the outbox goes behind it`() = runBlocking {
        val sets = testSetsRepository(api, store)

        val added = async { sets.addSet(EntryRequest(setNumber = "10305-1", quantity = 1)) }
        while (server.requestCount == 0) delay(10)
        val stepped = sets.changeQuantityBy("10305-1", 1)

        assertTrue((added.await() as Outcome.Success).buffered)
        assertTrue("the step waits behind the set instead of meeting a 404", (stepped as Outcome.Success).buffered)
        assertEquals(
            listOf("10305-1", "10305-1"),
            outbox.all("a").map { it.editing.target }
        )
        assertTrue(outbox.all("a")[0].editing is Editing.RecordSet)
        assertEquals("only the set's attempt reached the server", 1, server.requestCount)
    }
}
