package ch.brickinventoryapp.offline.room

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.PartEntry
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.Editing
import ch.brickinventoryapp.offline.FilterColumns
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Some rows of a long list change, the others are neither read nor written: changes from the server in one step, a
 * tapped edit by its key, a cleanup only when the account changes.
 *
 * Counter-checks (each seen red in the test it names):
 *   A  OfflineStore.adoptChanges back to one stock.upsertOne per row → “six hundred changes …” (602 revisions)
 *   C  InventoryDao.deleteKeys without chunks → “more keys than …” (too many SQL variables)
 *   D  AreaLists.claim without the comparison → “another account's rows …” (cleaned again for the same account)
 *   E  AreaLists.applyChangeTo without `reach` → “an edit of one part …” (the unreadable neighbour is gone)
 * Deleting index entries by area and key instead of by docid stays green: 301 full reads of the index fit into the limit
 * here, so only the single transaction and revision are proven, not the docid.
 */
@RunWith(RobolectricTestRunner::class)
class PartialWriteTest {
    private val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), InventoryDatabase::class.java)
        .allowMainThreadQueries().build()
    private val stock = RoomInventory(db, StockGate())
    private var area = "a"
    private val store = testOfflineStore(stock, RoomOutbox(db, StockGate(), BrickJson), { area })

    @After
    fun tearDown() = db.close()

    private fun part(n: Int, name: String = "Brick 2 x $n") =
        PartView(partNumber = "$n", blPartNumber = "$n", colorId = 5, partName = name, totalQuantity = 1)

    private fun rows(sql: String) = db.query(sql, null).use { it.count }

    @Test
    fun `six hundred changes in a long list are one step and leave the index right`() = runBlocking {
        store.adopt(Slots.PARTS, List(LONG) { part(it) })
        val before = stock.observeRevision("a", StockKind.PARTS).first()
        val renamed = (100 until 400).map { part(it, "Tile $it") } + part(7, "Plate 1 x 1")
        val changed = List(300) { part(LONG + it) } + renamed

        val start = System.nanoTime()
        store.adoptChanges(Slots.PARTS, changed, listOf(Slots.partKey("8", 5)), "c2", "a")
        val ms = (System.nanoTime() - start) / 1_000_000

        assertEquals("observers read the list once", before + 1, stock.observeRevision("a", StockKind.PARTS).first())
        assertEquals("one index entry per row", LONG + 299, rows("SELECT * FROM stock_grams"))
        assertEquals(LONG + 299, rows("SELECT * FROM stock"))
        val plates = store.read(Slots.PARTS, FilterColumns(searchText = "plate 1"))!!.list
        assertEquals(listOf("7"), plates.map { it.partNumber })
        assertEquals("c2", store.tags.changesCursor(Slots.PARTS, "a"))
        println("adoptChanges: ${changed.size} of $LONG parts in $ms ms")
        // Row by row 300 parts took 5 s in 20,000; the margin is for a loaded machine, not for the old way.
        assertTrue("took $ms ms", ms < 2_000)
    }

    @Test
    fun `more keys than one statement can carry are deleted in portions`() = runBlocking {
        val keys = List(33_000) { "$it" }
        db.stock().replace("a", "PARTS", keys.mapIndexed { i, k -> InventoryRow("a", "PARTS", k, i, "{}") }, 1)
        stock.replace("a", StockKind.PARTS, emptyList(), 2)
        assertEquals(0, rows("SELECT * FROM stock"))
    }

    @Test
    fun `another account's rows go once, when the account changes`() = runBlocking {
        db.stock().addOne(listOf(InventoryRow("old", "SETS", "x", 0, "{}")))
        store.adopt(Slots.SETS, listOf(SetView(setNumber = "1-1")))
        assertEquals(0, rows("SELECT * FROM stock WHERE area = 'old'"))

        db.stock().addOne(listOf(InventoryRow("old", "SETS", "x", 0, "{}")))
        store.adopt(Slots.SETS, listOf(SetView(setNumber = "2-1")))
        assertEquals("no scan for the same account", 1, rows("SELECT * FROM stock WHERE area = 'old'"))
        area = "b"
        store.adopt(Slots.SETS, listOf(SetView(setNumber = "3-1")))
        assertEquals("the successor clears both", 1, rows("SELECT * FROM stock"))
    }

    @Test
    fun `an edit of one part reads and writes that part alone, a new one goes to the front`() = runBlocking {
        val parts = listOf("3001", "3001a", "3002").map { ManualPartView(partNumber = it, colorId = 5, quantity = 1, version = "1") }
        store.adopt(Slots.MANUAL_PARTS, parts)
        db.openHelper.writableDatabase.execSQL("UPDATE stock SET content = 'broken' WHERE `key` LIKE '3002|%'")

        store.queue.buffer(Editing.EditPart("3001", 5, QuantityChange(quantity = 3, step = 2), owner = null, base = "1"))
        store.queue.buffer(Editing.RecordPart(PartEntry(number = "3020", colorId = 5, quantity = 4)))
        store.queue.buffer(Editing.DeletePart("3001a", 5, owner = null, base = "1"))

        assertEquals(listOf("3020" to 4, "3001" to 3), store.read(Slots.MANUAL_PARTS)!!.list.map { it.partNumber to it.quantity })
        assertEquals("the row nobody touched was not even decoded", 1, rows("SELECT * FROM stock WHERE content = 'broken'"))
    }

    private companion object {
        const val LONG = 20_000
    }
}
