package ch.brickinventoryapp.offline

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.room.InventoryDatabase
import ch.brickinventoryapp.offline.room.RoomInventory
import ch.brickinventoryapp.offline.room.RoomOutbox
import ch.brickinventoryapp.offline.room.StockGate
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import kotlinx.serialization.Serializable
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.Collections
import java.util.concurrent.Executors

/**
 * How the store observes Room: decoding off the collector's thread, a filtered view from its own query, one row
 * without the list.
 *
 * Counter-checks (each measured red once):
 *   A  flowOn(background) removed from OfflineStore.observe → red "a list is decoded and arranged on the store's
 *      thread" (both run on the test thread)
 *   B  the filtered observe decodes the whole list first, then asks the filter → red "a filtered view reads only
 *      its rows" (the unreadable row outside the filter is logged)
 *   C  distinctUntilChanged left out of OfflineStore.observeOne and RoomInventory.observeOne → red "one row is
 *      observed without the others" (a change to another row emits the same row again)
 *   D  OfflineStore.observe decoding with lists.decode instead of its IncrementalList → red "a change decodes only the
 *      rows that changed" (all four rows decoded again) (not yet run, 20.12.2026)
 */
@RunWith(RobolectricTestRunner::class)
class StoreObservationTest {

    private val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), InventoryDatabase::class.java)
        .allowMainThreadQueries().build()
    private val stock = RoomInventory(db, StockGate())
    private val decodeThread = Executors.newSingleThreadExecutor { Thread(it, "store-decode") }
    private val decodedOn: MutableList<String> = Collections.synchronizedList(mutableListOf())
    private val logged: MutableList<String> = Collections.synchronizedList(mutableListOf())
    private val store = testOfflineStore(
        stock,
        RoomOutbox(db, StockGate(), BrickJson),
        { "a" },
        log = { logged += it },
        background = decodeThread.asCoroutineDispatcher()
    )

    @Serializable
    private data class NameRow(val name: String)

    /** Rows of plain names; reading one records the thread it ran on. */
    private val names = Domain(
        StockKind.PARTS,
        StoreShape(NameRow.serializer(), ::NameRow, { row: NameRow -> row.name.also { decodedOn += thread() } }),
        { it },
        columns = { FilterColumns(searchText = it.lowercase()) }
    )

    // Without the coroutine's debug suffix.
    private fun thread() = Thread.currentThread().name.substringBefore(" @")

    @After
    fun tearDown() {
        db.close()
        decodeThread.shutdown()
    }

    @Test
    fun `a list is decoded and arranged on the store's thread`() = runBlocking {
        store.adopt(names, listOf("b", "a"))
        decodedOn.clear()
        var arrangedOn = ""
        val byName = Comparator<String> { a, b -> a.compareTo(b).also { arrangedOn = thread() } }
        val list = store.observe(names, order = byName).first()
        assertEquals(listOf("a", "b"), list.list)
        assertEquals(listOf("store-decode", "store-decode"), decodedOn.toList())
        assertEquals("store-decode", arrangedOn)
    }

    @Test
    fun `a filtered view reads only its rows and follows a change`() = runBlocking {
        store.adopt(names, listOf("Brick", "Plate"))
        stock.syncRows("a", StockKind.PARTS, stock.read("a", StockKind.PARTS).list + LocalRow("x", "kein Text", FilterColumns("x")))
        val views = mutableListOf<List<String>>()
        // Rows and status are two queries: a status change can arrive before the rows, so count list changes only.
        val job = launch {
            store.observe(names, FilterColumns(searchText = "b")).map { it.list }.distinctUntilChanged().take(2).toList(views)
        }
        while (views.isEmpty()) yield()
        store.adopt(names, listOf("Brick", "Bar", "Plate"))
        job.join()
        assertEquals(listOf(listOf("Brick"), listOf("Brick", "Bar")), views)
        assertTrue("nothing outside the filter was read: $logged", logged.isEmpty())
    }

    @Test
    fun `one row is observed without the others`() = runBlocking {
        store.adopt(names, listOf("Brick", "Plate"))
        val seen = mutableListOf<String?>()
        val job = launch { store.observeOne(names, "Plate").take(2).toList(seen) }
        while (seen.isEmpty()) yield()
        store.adopt(names, listOf("Brick", "Bar", "Plate"))
        store.adopt(names, listOf("Brick"))
        job.join()
        assertEquals(listOf("Plate", null), seen)
    }

    @Test
    fun `a change decodes only the rows that changed`() = runBlocking {
        store.adopt(names, listOf("a", "b", "c"))
        val views = mutableListOf<List<String>>()
        val job = launch { store.observe(names).map { it.list }.distinctUntilChanged().take(2).toList(views) }
        while (views.isEmpty()) yield()
        decodedOn.clear()
        store.adopt(names, listOf("a", "b", "c", "d"))
        job.join()
        assertEquals(listOf("a", "b", "c", "d"), views.last())
        assertEquals("only the new row is parsed", 1, decodedOn.size)
    }
}
