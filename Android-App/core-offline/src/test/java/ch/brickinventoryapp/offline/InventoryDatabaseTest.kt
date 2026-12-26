package ch.brickinventoryapp.offline

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.testSetItem
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.Outbox.DiscardedItem
import ch.brickinventoryapp.offline.room.InventoryDatabase
import ch.brickinventoryapp.offline.room.RoomInventory
import ch.brickinventoryapp.offline.room.RoomOutbox
import ch.brickinventoryapp.offline.room.StockGate
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The Room store itself (only in CI: Room needs Android). The same
 * promises as the in-memory stores, against a real SQLite database.
 *
 * Counter-checks: to be measured in CI as soon as the run is green —
 *   A  in InventoryDao.beobachte remove `ORDER BY position` → “keeps the order”
 *   patch store-changes-whole-list (OfflineStore's change replaces the
 *      whole list again) → red “a local edit writes only the affected row”
 *   patch discarded-never-acknowledged (RoomOutbox.acknowledgeDiscarded deletes nothing)
 *      → red “a discarded item stays in the database until …”
 *   RoomOutbox.settle without dao.remove (seen red 13.12.2026) → red “a settled item is held, keeps its hint …”
 *   A  RoomInventory.rows() narrowing by the first search's pieces although the second has none → red “a second search …”
 * Counter-checks (18.12.2026, not yet run):
 *   upsertOne() deleting and re-adding the list (as adoptOne did) → red “one row is written in place …” (the row
 *      moves to the end); bump() left out of syncRows() → red “the revision moves only …”; replace() bumping without
 *      the comparison → red there too (an identical list moves it)
 *   the grams query `:grams IS NULL OR …` reduced to the LIKE → not red (same result): the index is speed, its proof
 *      is that „inside a word“ and „a search of two characters“ give the LIKE's answer with it
 */
@RunWith(RobolectricTestRunner::class)
class InventoryDatabaseTest {

    private val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), InventoryDatabase::class.java)
        .allowMainThreadQueries().build()
    private val stock = RoomInventory(db, StockGate())
    private val outbox = RoomOutbox(db, StockGate(), BrickJson)

    @After
    fun tearDown() = db.close()

    @Test
    fun `one row is written in place, the others keep their order, a replaced key goes`() = runBlocking {
        stock.replace("a", StockKind.SETS, listOf(LocalRow("1", "{}"), LocalRow("7820", "{}"), LocalRow("3", "{}")), 42L)
        stock.upsertOne("a", StockKind.SETS, "1", LocalRow("1", "{\"q\":2}"), null, 43L)
        stock.upsertOne("a", StockKind.SETS, "7820-1", LocalRow("7820-1", "{}"), "7820", 44L)
        val l = stock.read("a", StockKind.SETS)
        assertEquals(listOf("1", "3", "7820-1"), l.list.map { it.key })
        assertEquals("{\"q\":2}", l.list.first().content)
        assertEquals(44L, l.state)
        stock.upsertOne("a", StockKind.SETS, "3", null, null, null)
        assertEquals(listOf("1", "7820-1"), stock.read("a", StockKind.SETS).list.map { it.key })
    }

    @Test
    fun `the revision moves only when the rows change`() = runBlocking {
        val rows = listOf(LocalRow("1", "{}"), LocalRow("2", "{}"))
        stock.replace("a", StockKind.PARTS, rows, 1L)
        val first = stock.observeRevision("a", StockKind.PARTS).first()
        stock.replace("a", StockKind.PARTS, rows, 2L)
        assertEquals("the same list from the server again", first, stock.observeRevision("a", StockKind.PARTS).first())
        stock.syncRows("a", StockKind.PARTS, listOf(LocalRow("1", "{\"x\":1}"), LocalRow("2", "{}")))
        val second = stock.observeRevision("a", StockKind.PARTS).first()
        assertEquals(first + 1, second)
        stock.upsertOne("a", StockKind.PARTS, "2", LocalRow("2", "{}"), null, null)
        assertEquals("an unchanged row", second, stock.observeRevision("a", StockKind.PARTS).first())
    }

    @Test
    fun `the search finds inside a word, by a short search and after a row changes`() = runBlocking {
        val part = { key: String, text: String -> LocalRow(key, "{}", FilterColumns(searchText = text)) }
        stock.replace("a", StockKind.PARTS, listOf(part("p", "3001pr0001\nbrick 2 x 4"), part("q", "3002\nplate")), 1L)
        val find = { s: String -> runBlocking { stock.filter("a", StockKind.PARTS, FilterColumns(searchText = s)) }.list.map { it.key } }
        assertEquals(listOf("p"), find("pr00"))
        assertEquals(listOf("p"), find("2 x"))
        assertEquals(listOf("p", "q"), find("30"))
        assertEquals("no hit across a field", emptyList<String>(), find("01b"))
        stock.syncRows("a", StockKind.PARTS, listOf(part("p", "3001\nbrick"), part("q", "3002\nplate")))
        assertEquals("the index follows the change", emptyList<String>(), find("pr00"))
        stock.upsertOne("a", StockKind.PARTS, "r", part("r", "6141\nround plate"), null, null)
        assertEquals(listOf("q", "r"), find("plate"))
    }

    @Test
    fun `a second search widens the first, also when one of them is too short for the index`() = runBlocking {
        val part = { key: String, text: String, color: String -> LocalRow(key, "{}", FilterColumns(searchText = text, color = color)) }
        stock.replace(
            "a",
            StockKind.PARTS,
            listOf(part("p", "3001\nbrick 2 x 4", "Red"), part("q", "x1\nmein stein", "Red"), part("r", "3003\nbrick 2 x 2", "Blue")),
            1L
        )
        val find = { f: FilterColumns -> runBlocking { stock.filter("a", StockKind.PARTS, f) }.list.map { it.key } }
        assertEquals(listOf("p", "q", "r"), find(FilterColumns(searchText = "stein", searchAlso = "brick")))
        assertEquals(
            "the other filters still restrict",
            listOf("p", "q"),
            find(FilterColumns("stein", color = "Red", searchAlso = "brick"))
        )
        assertEquals("short beside long", listOf("p", "q", "r"), find(FilterColumns(searchText = "stein", searchAlso = "br")))
        assertEquals("long beside short", listOf("p", "q", "r"), find(FilterColumns(searchText = "x1", searchAlso = "brick")))
        assertEquals("alone it narrows", listOf("q"), find(FilterColumns(searchText = "stein")))
    }

    @Test
    fun `keeps the order and the state per area`() = runBlocking {
        stock.replace("a", StockKind.SETS, listOf(LocalRow("2", "{}"), LocalRow("1", "{}")), 42L)
        stock.replace("b", StockKind.SETS, listOf(LocalRow("9", "{}")), 7L)
        val a = stock.observe("a", StockKind.SETS).first()
        assertEquals(listOf("2", "1"), a.list.map { it.key })
        assertEquals(42L, a.state)
        stock.cleanOther("a")
        assertEquals(emptyList<LocalRow>(), stock.read("b", StockKind.SETS).list)
        assertNull(stock.read("b", StockKind.SETS).state)
    }

    @Test
    fun `a local change keeps the server state`() = runBlocking {
        stock.replace("a", StockKind.SETS, listOf(LocalRow("1", "{}")), 42L)
        stock.replace("a", StockKind.SETS, listOf(LocalRow("1", "{}"), LocalRow("2", "{}")), null)
        assertEquals(42L, stock.read("a", StockKind.SETS).state)
    }

    /** Writes every INSERT, UPDATE and DELETE on `stock` into a log table. */
    private fun writeLog(): () -> List<String> {
        val sql = db.openHelper.writableDatabase
        sql.execSQL("CREATE TABLE protokoll (was TEXT NOT NULL)")
        for (kind in listOf("INSERT", "UPDATE", "DELETE")) {
            val row = if (kind == "DELETE") "old" else "new"
            sql.execSQL(
                "CREATE TRIGGER protokoll_$kind AFTER $kind ON stock BEGIN " +
                    "INSERT INTO protokoll VALUES ('$kind ' || $row.`key`); END"
            )
        }
        return {
            sql.query("SELECT was FROM protokoll ORDER BY rowid").use { c ->
                buildList { while (c.moveToNext()) add(c.getString(0)) }
            }
        }
    }

    @Test
    fun `a local edit writes only the affected row`() = runBlocking {
        val store = testOfflineStore(stock, outbox, { "a" })
        store.adopt(
            Slots.SETS,
            listOf(
                testSetItem(setNumber = "1-1", quantity = 1),
                testSetItem(setNumber = "2-1", quantity = 1),
                testSetItem(setNumber = "3-1", quantity = 1)
            ).map {
                it.asView()
            }
        )
        val written = writeLog()
        store.queue.buffer(Editing.SetQuantity("2-1", 1))
        assertEquals(listOf("UPDATE 2-1"), written())
        assertEquals(listOf("1-1", "2-1", "3-1"), store.read(Slots.SETS)!!.list.map { it.setNumber })
        assertEquals(listOf(1, 2, 1), store.read(Slots.SETS)!!.list.map { it.quantity })
    }

    @Test
    fun `a discarded item stays in the database until it is acknowledged, and sign-out clears it`() = runBlocking {
        val item = DiscardedItem("k1", "10001-1", "gibt es nicht", 404)
        outbox.rememberDiscarded("a", item)
        // A second access to the same database, as after a restart of the app.
        assertEquals(listOf(item), RoomOutbox(db, StockGate(), BrickJson).discarded("a").first())
        assertEquals(emptyList<DiscardedItem>(), outbox.discarded("b").first())
        assertEquals("no list of the stock sees it", emptyList<LocalRow>(), stock.read("a", StockKind.SETS).list)
        outbox.acknowledgeDiscarded("a", "k1")
        assertEquals(emptyList<DiscardedItem>(), outbox.discarded("a").first())
        outbox.rememberDiscarded("a", item.copy(id = "k2"))
        stock.empty()
        assertEquals(emptyList<DiscardedItem>(), outbox.discarded("a").first())
    }

    /**
     * Counter-checks (as patches, not yet run): InventoryDao.append without deleteKeys → red (the key exists, the
     * insert fails); append keeping an existing row's position → red „a repeated item moves behind the others“.
     */
    @Test
    fun `discarded items keep their order and a repeated item moves behind the others`() = runBlocking {
        val first = DiscardedItem("k1", "10001-1", "gibt es nicht", 404)
        val second = DiscardedItem("k2", "10002-1", "gibt es nicht", 404)
        outbox.rememberDiscarded("a", first)
        outbox.rememberDiscarded("a", second)
        assertEquals(listOf("k1", "k2"), outbox.discarded("a").first().map { it.id })
        outbox.rememberDiscarded("a", first.copy(message = "wieder"))
        assertEquals("a repeated item moves behind the others", listOf("k2", "k1"), outbox.discarded("a").first().map { it.id })
    }

    @Test
    fun `a settled item is held, keeps its hint and leaves the outbox`() = runBlocking {
        val editing = Editing.SetQuantity("10001-1", 1)
        val id = outbox.enqueue("a", editing, now = 5, key = "k-1")
        val hint = DiscardedItem("k-1", "10001-1", "gesperrt", 423)

        outbox.settle("a", id, HeldItem(0, editing, 5, conflict = false, message = "gesperrt", httpCode = 423), hint)

        assertEquals(emptyList<OutboxItem>(), outbox.all("a"))
        assertEquals(listOf(editing), outbox.held("a").first().map { it.editing })
        assertEquals(listOf(hint), outbox.discarded("a").first())
    }
}
