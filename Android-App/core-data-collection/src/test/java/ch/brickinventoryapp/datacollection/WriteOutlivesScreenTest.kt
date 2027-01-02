package ch.brickinventoryapp.datacollection

import ch.brickinventoryapp.contract.testing.testPartValuationItem
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.datacollection.testing.testSetsRepository
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.recoverAttempts
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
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
import java.util.concurrent.TimeUnit

/**
 * A write belongs to the device, not to the screen that asked for it: leaving the screen, a dying process or a session
 * that ends meanwhile keeps it, and a refresh that already holds it does not count it twice.
 *
 * Counter-checks (each seen red in the test it names):
 *   A  OfflineStore.serialized without NonCancellable → “a change whose screen is left …” (nothing waits)
 *   B  OfflineStore.write without attempts.begin → “an attempt cut off by the end of the process …” (nothing begun)
 *   C  applySent() always applying → “a refresh during the attempt …” (quantity 4 instead of 2)
 *   D  mayStillArrive back to `transient` → “a change that meets an ended session …” (nothing waits)
 */
class WriteOutlivesScreenTest {

    private var answer: () -> MockResponse = { MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE) }
    private var manualParts = """{"success":true,"total":0,"page":1,"page_size":0,"parts":[]}"""
    private var listStatus = 200
    private val server = MockWebServer().apply {
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse =
                if (request.method == "GET") TestApi.response(manualParts, listStatus) else answer()
        }
        start()
    }
    private val api = TestApi.forTarget(server)
    private val stock = StorageInventory()
    private val outbox = OutboxStorage()
    private val store = testOfflineStore(stock, outbox, { "a" })
    private val step = Editing.SetQuantity("10305-1", 1)

    @After
    fun tearDown() = server.shutdown()

    private suspend fun requested() { while (server.requestCount == 0) delay(5) }

    @Test
    fun `a change whose screen is left while it is sent waits when the server does not answer`() = runBlocking {
        store.adopt(Slots.SETS, listOf(SetView(setNumber = "10305-1", quantity = 1)))
        val screen = launch { testSetsRepository(api, store).changeQuantityBy("10305-1", 1) }
        requested()
        screen.cancel()
        screen.join()

        assertEquals(listOf(step), outbox.all("a").map { it.editing })
        assertEquals(2, store.read(Slots.SETS)!!.list.single().quantity)
    }

    @Test
    fun `an attempt cut off by the end of the process waits after the restart`() = runBlocking {
        store.adopt(Slots.SETS, listOf(SetView(setNumber = "10305-1", quantity = 1)))
        val attempt = async { testSetsRepository(api, store).changeQuantityBy("10305-1", 1) }
        requested()

        assertEquals("kept before the answer", listOf(step), outbox.started("a").map { it.editing })
        assertEquals("but nothing the user has to be told about", 0, outbox.count("a").first())

        // The restarted app: a new store over what lies on the device.
        val restarted = testOfflineStore(stock, outbox, { "a" })
        restarted.recoverAttempts()
        assertEquals(listOf(step), outbox.all("a").map { it.editing })
        assertEquals(2, restarted.read(Slots.SETS)!!.list.single().quantity)
        attempt.cancel()
    }

    @Test
    fun `a refresh during the attempt that already holds the change does not count it twice`() = runBlocking {
        manualParts = """{"success":true,"total":1,"page":1,"page_size":1,"parts":[""" +
            BrickJson.encodeToString(testPartValuationItem(partNumber = "3001", colorId = 5, quantity = 2, version = "1")) + "]}"
        answer = {
            TestApi.response("""{"success":true,"action":"added","part_number":"3001"}""").setBodyDelay(300, TimeUnit.MILLISECONDS)
        }
        val parts = testPartsRepository(api, store)
        val added = async { parts.addPart("3001", 5, "Red", null, 2, null, Condition.NEW, null, null) }
        requested()
        parts.refreshManualParts()
        // The list is asked for once more afterwards; without that answer too it must not show the addition twice.
        listStatus = 400

        assertTrue(added.await() is Outcome.Success)
        assertEquals(listOf(2), store.read(Slots.MANUAL_PARTS)!!.list.map(ManualPartView::quantity))
        assertEquals("nothing left behind", emptyList<Any>(), outbox.started("a") + outbox.all("a"))
    }

    @Test
    fun `a change that meets an ended session waits for the next sign-in`() = runBlocking {
        answer = { TestApi.response("""{"success":false,"error":"abgelaufen"}""", 401) }
        val r = testSetsRepository(api, store).changeQuantityBy("10305-1", 1)

        assertTrue((r as Outcome.Success).buffered)
        assertEquals(listOf(step), outbox.all("a").map { it.editing })
    }
}
