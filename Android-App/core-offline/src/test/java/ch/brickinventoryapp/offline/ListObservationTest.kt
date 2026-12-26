package ch.brickinventoryapp.offline

import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.testPart
import ch.brickinventoryapp.contract.testing.testSetItem
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Collections

/**
 * An observed list decodes only the rows that changed since its last emission, a read counts what it could not
 * decode, and the server's page tags of a list live and die with the list they describe.
 *
 * Counter-checks (A and D broken by hand on 20.12.2026 and seen red; B, C, E, F are pitest mutants of
 * :core-offline that SURVIVED before these tests and are KILLED by them):
 *   A  IncrementalList reuses a row only when it differs (`before.first == z` negated) → red "an unchanged row is not
 *      decoded again" (row 1 decoded anew, row 2 keeps its old quantity)
 *   B  IncrementalList reports at `discarded >= 0` → red "an unreadable row is counted per emission" (a log line for the
 *      readable emission)
 *   C  AreaLists.decode counting `size + read` or reporting at `discarded >= 0` → red "a read counts the unreadable rows and logs
 *      only them"
 *   D  adopt() without forgetting the old tags before the rows → red "a write that dies forgets the old tags" and
 *      "the tags follow the stored list"
 *   E  adopt() without remembering the new tags, ListTags.confirmUnchanged or forget without its write → red
 *      "the tags follow the stored list"
 *   F  Slots.SETS keyed by "" → red "two sets stay two rows"; its search text without the year → red "a set
 *      is found by its year and its theme"
 *   G  Slots.PARTS without its searchAlso → red "a part is found by the German name …"
 */
class ListObservationTest {

    private val stock = StorageInventory()
    private val messages: MutableList<String> = Collections.synchronizedList(mutableListOf())
    private var now = 1L
    private val store = testOfflineStore(stock, OutboxStorage(), { "a" }, clock = { now }, log = { messages += it })

    private fun set(number: String, quantity: Int = 1, year: Int? = 1990) =
        testSetItem(setNumber = number, quantity = quantity, year = year).asView()

    private suspend fun rows() = stock.read("a", StockKind.SETS).list

    @Test
    fun `an unchanged row is not decoded again`() = runBlocking {
        store.adopt(Slots.SETS, listOf(set("1"), set("2")))
        val seen: MutableList<Local<SetView>> = Collections.synchronizedList(mutableListOf())
        val job = launch { store.observe(Slots.SETS).collect { seen += it } }
        while (seen.isEmpty()) yield()
        val (one, two) = rows()
        val changed = Slots.SETS.form.encode(BrickJson, set("2", quantity = 5))
        stock.replace("a", StockKind.SETS, listOf(one, two.copy(content = changed), rowOf(set("3"))), 2L)
        while (seen.size < 2) yield()
        job.cancel()
        val (before, after) = seen
        assertSame("row 1 comes from the previous emission", before.list[0], after.list[0])
        assertNotSame(before.list[1], after.list[1])
        assertEquals(listOf(1 to 1, 5 to 2, 1 to 3), after.list.map { it.quantity to it.setNumber.toInt() })
    }

    @Test
    fun `an unreadable row is counted per emission`() = runBlocking {
        store.adopt(Slots.SETS, listOf(set("1")))
        val seen: MutableList<Local<SetView>> = Collections.synchronizedList(mutableListOf())
        val job = launch { store.observe(Slots.SETS).collect { seen += it } }
        while (seen.isEmpty()) yield()
        val intact = rows()
        stock.replace("a", StockKind.SETS, intact + LocalRow("broken", """{"quantity":"many"}"""), 2L)
        while (seen.size < 2) yield()
        stock.replace("a", StockKind.SETS, intact, 3L)
        while (seen.size < 3) yield()
        job.cancel()
        assertEquals(listOf(0, 1, 0), seen.map { it.discarded })
        assertEquals("one report, for the emission that had the row: $messages", 1, messages.size)
        assertTrue(messages.single(), "1 of 2" in messages.single())
    }

    @Test
    fun `a read counts the unreadable rows and logs only them`() = runBlocking {
        store.adopt(Slots.SETS, listOf(set("1")))
        assertEquals(0, store.read(Slots.SETS)!!.discarded)
        assertEquals("nothing to report", emptyList<String>(), messages.toList())
        stock.replace("a", StockKind.SETS, rows() + LocalRow("broken", """{"quantity":"many"}"""), 2L)
        val read = store.read(Slots.SETS)!!
        assertEquals(listOf("1"), read.list.map { it.setNumber })
        assertEquals(1, read.discarded)
        assertTrue(messages.joinToString(), messages.single().let { "SETS" in it && "1 of 2" in it })
    }

    @Test
    fun `the tags follow the stored list`() = runBlocking {
        store.adopt(Slots.SETS, listOf(set("1")), tags = listOf("\"p1\"", "\"p2\""))
        assertEquals(listOf("\"p1\"", "\"p2\""), store.tags.of(Slots.SETS, "a"))
        now = 7L
        store.tags.confirmUnchanged(Slots.SETS, "a")
        assertEquals("only the time of the delivery moves", Local(listOf(set("1")), 7L), store.read(Slots.SETS))
        assertEquals(listOf("\"p1\"", "\"p2\""), store.tags.of(Slots.SETS, "a"))
        store.tags.forget(StockKind.SETS, "a")
        assertNull(store.tags.of(Slots.SETS, "a"))
        store.adopt(Slots.SETS, listOf(set("1")), tags = listOf("\"p3\""))
        store.adopt(Slots.SETS, listOf(set("1")))
        assertNull("a list fetched without tags drops the old ones", store.tags.of(Slots.SETS, "a"))
    }

    @Test
    fun `a write that dies forgets the old tags`() = runBlocking {
        val dying = object : LocalInventory by stock {
            override suspend fun replace(area: String, kind: StockKind, rows: List<LocalRow>, state: Long?) =
                error("process died")
        }
        val store = testOfflineStore(dying, OutboxStorage(), { "a" })
        stock.rememberTags("a", StockKind.SETS, listOf("\"p1\""))
        assertThrows(IllegalStateException::class.java) {
            runBlocking { store.adopt(Slots.SETS, listOf(set("2")), tags = listOf("\"p2\"")) }
        }
        assertNull("no tag may name rows that were never written", stock.tags("a", StockKind.SETS))
    }

    @Test
    fun `two sets stay two rows`() = runBlocking {
        store.adopt(Slots.SETS, listOf(set("1"), set("2")))
        assertEquals(listOf("1", "2"), store.read(Slots.SETS)!!.list.map { it.setNumber })
    }

    @Test
    fun `a set is found by its year and its theme`() = runBlocking {
        store.adopt(Slots.SETS, listOf(set("1", year = 1990).copy(theme = "Castle"), set("2", year = null)))
        assertEquals(listOf("1"), store.read(Slots.SETS, FilterColumns(searchText = "castle"))!!.list.map { it.setNumber })
        assertEquals(listOf("1"), store.read(Slots.SETS, FilterColumns(searchText = "1990"))!!.list.map { it.setNumber })
        assertEquals(
            "no year counts as 0",
            listOf("2"),
            store.read(Slots.SETS, FilterColumns(searchText = "\n0"))!!.list.map { it.setNumber }
        )
    }

    @Test
    fun `a part is found by the German name its tile shows and by the name it was given`() = runBlocking {
        val brick = testPart(partNumber = "3001", partName = "Brick 2 x 4").asView()
        val own = testPart(partNumber = "x1", partName = "Mein Stein").asView()
        store.adopt(Slots.PARTS, listOf(brick, own, testPart(partNumber = "3070", partName = "Tile 1 x 1").asView()))
        val stone = FilterColumns(searchText = "Stein")
        assertEquals(listOf("3001", "x1"), store.read(Slots.PARTS, stone)!!.list.map { it.partNumber })
        assertEquals(listOf("3001", "x1"), store.observe(Slots.PARTS, stone).first().list.map { it.partNumber })
        assertEquals(listOf("3001"), store.read(Slots.PARTS, FilterColumns(searchText = "stein 2 x 4"))!!.list.map { it.partNumber })
    }

    private fun rowOf(value: SetView) = LocalRow(
        Slots.SETS.key(value),
        Slots.SETS.form.encode(BrickJson, value),
        Slots.SETS.columns(value),
        Slots.SETS.form.version
    )
}
