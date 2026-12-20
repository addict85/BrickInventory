package ch.brickinventoryapp.offline.room

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.LocalRow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.Collections

/**
 * What Room really runs when lists are written and watched, read from its query log: a list is read again only
 * when it changed, and a refresh that delivers the same list writes no row.
 *
 * Counter-checks (A run red on 20.12.2026, B and C not yet run):
 *   A  RoomInventory.observe back on dao.observe (Room re-runs it on every write to `stock`) → red "a write to
 *      another list does not read this one again" (a second read of PARTS after the SETS write)
 *   B  InventoryDao.replace deleting and re-inserting the list as before → red "an unchanged list writes no row"
 *      (DELETE and INSERT on `stock` in the log)
 *   C  replace without writeDifferences for a changed list (delete + insert all) → red "a changed list writes only
 *      its differences" (the unchanged rows are deleted and inserted)
 */
@RunWith(RobolectricTestRunner::class)
class TargetedObservationTest {

    private val log: MutableList<Pair<String, List<Any?>>> = Collections.synchronizedList(mutableListOf())
    private val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), InventoryDatabase::class.java)
        .allowMainThreadQueries()
        .setQueryCallback({ sql, args -> log += sql to args.toList() }, Runnable::run)
        .build()
    private val stock = RoomInventory(db, StockGate())

    @After
    fun tearDown() = db.close()

    private fun rows(vararg keys: String) = keys.map { LocalRow(it, "{\"n\":\"$it\"}") }

    // A snapshot under the list's lock: Room's callback may append while a test reads.
    private fun entries(): List<Pair<String, List<Any?>>> = synchronized(log) { log.toList() }

    private fun listReads(kind: StockKind) = entries().count { (sql, args) ->
        sql.startsWith("SELECT * FROM stock WHERE") && "ORDER BY position" in sql && kind.name in args
    }

    private fun stockWrites() = entries().filter { (sql, _) ->
        Regex("^(INSERT|UPDATE|DELETE)\\b.*\\bstock\\b(?!_)", RegexOption.IGNORE_CASE).containsMatchIn(sql)
    }.map { it.first }

    @Test
    fun `a write to another list does not read this one again`() = runBlocking {
        stock.replace("a", StockKind.PARTS, rows("1", "2"), 1L)
        // The write compares against the stored list with the same query; only the observer's reads count here.
        log.clear()
        val parts = mutableListOf<List<String>>()
        val job = launch { stock.observe("a", StockKind.PARTS).take(2).collect { parts += it.list.map { r -> r.key } } }
        while (listReads(StockKind.PARTS) == 0) yield()
        stock.replace("a", StockKind.SETS, rows("9"), 1L)
        // The SETS observer has seen its write once Room has handled the invalidation it caused.
        stock.observe("a", StockKind.SETS).first { it.list.isNotEmpty() }
        delay(SETTLE_MS)
        assertEquals("only the observer's first read so far", 1, listReads(StockKind.PARTS))
        log.clear()
        stock.syncRows("a", StockKind.PARTS, rows("1", "2", "3"))
        job.join()
        assertEquals(listOf(listOf("1", "2"), listOf("1", "2", "3")), parts)
        assertEquals("the write's own comparison and one read by the observer", 2, listReads(StockKind.PARTS))
    }

    @Test
    fun `an unchanged list writes no row`() = runBlocking {
        stock.replace("a", StockKind.PARTS, rows("1", "2", "3"), 1L)
        log.clear()
        stock.replace("a", StockKind.PARTS, rows("1", "2", "3"), 2L)
        assertEquals(emptyList<String>(), stockWrites())
        assertEquals("the time of the refresh still counts", 2L, stock.read("a", StockKind.PARTS).state)
    }

    @Test
    fun `a changed list writes only its differences`() = runBlocking {
        stock.replace("a", StockKind.PARTS, rows("1", "2", "3"), 1L)
        log.clear()
        stock.replace("a", StockKind.PARTS, listOf(LocalRow("1", "{\"n\":\"1\"}"), LocalRow("3", "{\"n\":\"x\"}")), 2L)
        val writes = stockWrites()
        assertTrue("row 2 goes: $writes", writes.any { it.startsWith("DELETE", ignoreCase = true) })
        assertTrue("row 3 is updated: $writes", writes.any { it.startsWith("UPDATE", ignoreCase = true) })
        assertTrue("nothing is inserted: $writes", writes.none { it.startsWith("INSERT", ignoreCase = true) })
        assertEquals(listOf("1", "3"), stock.read("a", StockKind.PARTS).list.map { it.key })
    }

    private companion object {
        /** Long enough for Room's refresh after the SETS write to have re-run any observer of `stock`. */
        const val SETTLE_MS = 300L
    }
}
