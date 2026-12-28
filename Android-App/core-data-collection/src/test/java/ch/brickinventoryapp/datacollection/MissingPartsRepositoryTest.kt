package ch.brickinventoryapp.datacollection

import ch.brickinventoryapp.dataapi.collection.StoredMissing
import ch.brickinventoryapp.dataapi.collection.UnsentMissing
import ch.brickinventoryapp.datacollection.testing.testMissingPartsRepository
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.model.domain.MissingParts
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * What a set lacks: read with the set's owner, saved like every edit (on the device first, the newest list of a set
 * replacing the ones waiting), and quiet against a server that does not know the function.
 *
 * Counter-checks (not measured, unless named):
 *   A  load() without the look into what waits → red “a list not sent yet comes before the server's”
 *   B  save() without the first `here.update` → red “the count is known while the save is on its way” (null)
 *   C  load() passing a 404 on as a failure → red “an older server keeps nothing …”; `held()` always false → red there
 *   D  Editing.SetMissing.replaces null → red “offline the newest list waits” (two waiting)
 *   E  Editing.SetMissing.inList true → red “saving leaves the gallery's list alone” (its tags are gone)
 */
class MissingPartsRepositoryTest {

    private var get: () -> MockResponse = { TestApi.response(LIST) }
    private var put: () -> MockResponse = { TestApi.response(LIST) }
    private val bodies = mutableListOf<String>()
    private val server = MockWebServer().apply {
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse =
                if (request.method == "GET") {
                    get()
                } else {
                    bodies += request.body.readUtf8()
                    put()
                }
        }
        start()
    }
    private val outbox = OutboxStorage()
    private val store = testOfflineStore(StorageInventory(), outbox, { "a" })
    private val repository = testMissingPartsRepository(TestApi.forTarget(server), store)

    private val two = MissingParts(mapOf(PartialKey("3001", 4) to 2))
    private val three = MissingParts(mapOf(PartialKey("3001", 4) to 2), mapOf("fig-1" to 1))

    @After
    fun tearDown() = server.shutdown()

    @Test
    fun `the stored list comes with its owner, a foreign set has none`() = runBlocking {
        assertEquals(Outcome.Success(StoredMissing(owned = true, kept = true, three)), repository.load(SET))
        get = { TestApi.response("""{"success":true,"set_number":"$SET","owned":false,"missing_total":0,"parts":[],"minifigs":[]}""") }
        assertEquals(Outcome.Success(StoredMissing(owned = false, kept = false)), repository.load(SET))
        get = { TestApi.response("""{"success":false}""", 500) }
        assertTrue("a failed question is not an empty list", repository.load(SET) is Outcome.Failure)
    }

    @Test
    fun `online the list goes out at once, whole, and nothing is left behind`() = runBlocking {
        assertEquals(Outcome.Success(Unit), repository.save(SET, two))
        assertEquals(listOf("""{"parts":[{"part_number":"3001","color_id":4,"quantity":2}],"minifigs":[]}"""), bodies)
        assertEquals(emptyList<Any>(), outbox.all("a") + outbox.started("a"))
        assertEquals("whoever shows the count asks again", UnsentMissing(null, saves = 1), repository.observeUnsent(SET).first())
    }

    @Test
    fun `offline the newest list waits, and is what the set lacks until it is sent`() = runBlocking {
        put = { MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST) }
        repository.save(SET, two)
        repository.save(SET, three)
        assertEquals(listOf(Editing.SetMissing(SET, three)), outbox.all("a").map { it.editing })
        assertEquals(3, repository.observeUnsent(SET).first().count)
        assertNull("another set has nothing waiting", repository.observeUnsent("1-1").first().count)
    }

    @Test
    fun `a list not sent yet comes before the server's`() = runBlocking {
        put = { MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST) }
        repository.save(SET, MissingParts())
        assertEquals("complete here, three missing there", MissingParts(), (repository.load(SET) as Outcome.Success).data.missing)
    }

    @Test
    fun `the count is known while the save is on its way`() = runBlocking {
        val answer = CountDownLatch(1)
        put = {
            answer.await(5, TimeUnit.SECONDS)
            TestApi.response(LIST)
        }
        val saving = async { repository.save(SET, two) }
        while (bodies.isEmpty()) kotlinx.coroutines.delay(5)
        assertEquals(2, repository.observeUnsent(SET).first().count)
        answer.countDown()
        saving.await()
        assertNull(repository.observeUnsent(SET).first().count)
    }

    @Test
    fun `an older server keeps nothing, and a set that is gone is no error`() = runBlocking {
        get = { TestApi.response("""{"success":false,"error":"nope"}""", 404) }
        put = get
        assertEquals(Outcome.Success(StoredMissing(owned = false, kept = false)), repository.load(SET))
        store.adopt(Slots.SETS, listOf(SetView(setNumber = SET)))
        assertEquals("the gallery knows it is owned", Outcome.Success(StoredMissing(owned = true, kept = false)), repository.load(SET))
        assertEquals(Outcome.Success(Unit), repository.save(SET, two))
        assertEquals(emptyList<Any>(), outbox.all("a"))
    }

    @Test
    fun `saving leaves the gallery's list alone`() = runBlocking {
        store.adopt(Slots.SETS, listOf(SetView(setNumber = SET)), tags = listOf("t1"))
        put = {
            // A refresh in the middle of the attempt: for an edit of the list it would mean fetching it whole.
            runBlocking { store.adopt(Slots.SETS, listOf(SetView(setNumber = SET)), tags = listOf("t2")) }
            TestApi.response(LIST)
        }
        repository.save(SET, two)
        assertEquals(listOf("t2"), store.tags.of(Slots.SETS, "a"))
    }

    private companion object {
        const val SET = "91126-1"
        const val LIST = """{"success":true,"set_number":"91126-1","owned":true,"missing_total":3,
            "parts":[{"part_number":"3001","color_id":4,"quantity":2}],"minifigs":[{"fig_number":"fig-1","quantity":1}]}"""
    }
}
