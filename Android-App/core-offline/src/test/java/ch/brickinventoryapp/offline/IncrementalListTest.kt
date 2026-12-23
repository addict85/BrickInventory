package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import kotlinx.serialization.Serializable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

/**
 * A change to one row of a large ordered list decodes that row alone and places it with a binary search; every
 * other row and its place are kept. The result equals a full stable sort of the stored list.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  IncrementalList decoding every row (`before.fingerprint == fingerprint` negated) → red "one changed row is
 *      decoded and placed alone" (decoded = 2,000)
 *
 * Counter-checks (planned, verify in test phase):
 *   B  IncrementalList.arrange() always sorting the whole list → red the same test (comparisons over 20,000)
 *   C  arrange() without the tie-break by store order → red "rows equal in order keep the store's order"
 *   D  tiesStillHold() always true → red "a store that reorders equal rows is sorted anew"
 *   E  the removed row kept in `staying` → red "a removed row leaves the ordered list"
 */
class IncrementalListTest {

    @Serializable
    private data class Item(val name: String, val weight: Int)

    private val decoded = AtomicInteger()
    private val compared = AtomicInteger()

    private val items = Domain(
        StockKind.PARTS,
        StoreShape(Item.serializer(), { item: Item -> item }, { item: Item -> item.also { decoded.incrementAndGet() } }),
        { it.name },
    )
    private val byWeight = Comparator<Item> { a, b -> compared.incrementAndGet().let { a.weight.compareTo(b.weight) } }
    private val store = testOfflineStore(StorageInventory(), OutboxStorage(), { "a" })

    private val many = (0 until 2_000).map { Item("i$it", (it * 7919) % 2_000) }

    /** The first two lists [observed] emits while [change] runs after the first. */
    private fun twoLists(observed: Flow<Local<Item>>, change: suspend () -> Unit): List<List<Item>> = runBlocking {
        val seen = mutableListOf<Local<Item>>()
        val job = launch { observed.take(2).toList(seen) }
        while (seen.isEmpty()) yield()
        decoded.set(0)
        compared.set(0)
        change()
        job.join()
        seen.map { it.list }
    }

    @Test
    fun `one changed row is decoded and placed alone`() {
        runBlocking { store.adopt(items, many) }
        val changed = many.toMutableList().also { it[17] = Item("i17", 1_500) }
        val (_, after) = twoLists(store.observe(items, order = byWeight)) { store.adopt(items, changed) }
        assertEquals(1, decoded.get())
        assertTrue("comparisons: ${compared.get()}", compared.get() <= 2 * 11 + 2)
        assertEquals(changed.sortedWith(byWeight), after)
    }

    @Test
    fun `rows equal in order keep the store's order`() {
        val tied = listOf(Item("a", 1), Item("b", 0), Item("c", 1), Item("d", 1))
        runBlocking { store.adopt(items, tied) }
        val (_, after) = twoLists(store.observe(items, order = byWeight)) {
            store.adopt(items, tied + Item("e", 1))
        }
        assertEquals(listOf("b", "a", "c", "d", "e"), after.map { it.name })
    }

    @Test
    fun `a store that reorders equal rows is sorted anew`() {
        val tied = listOf(Item("a", 1), Item("b", 1), Item("c", 1))
        runBlocking { store.adopt(items, tied) }
        val (_, after) = twoLists(store.observe(items, order = byWeight)) {
            store.adopt(items, listOf(Item("c", 1), Item("b", 1), Item("a", 1)))
        }
        assertEquals(listOf("c", "b", "a"), after.map { it.name })
    }

    @Test
    fun `a removed row leaves the ordered list`() {
        runBlocking { store.adopt(items, many) }
        val (_, after) = twoLists(store.observe(items, order = byWeight)) { store.adopt(items, many - many[3]) }
        assertEquals(0, decoded.get())
        assertEquals((many - many[3]).sortedWith(byWeight), after)
    }

    @Test
    fun `without an order the store's order is kept and only the changed row is decoded`() {
        runBlocking { store.adopt(items, many) }
        val changed = many.toMutableList().also { it[5] = Item("i5", -1) }
        val (_, after) = twoLists(store.observe(items)) { store.adopt(items, changed) }
        assertEquals(1, decoded.get())
        assertEquals(changed, after)
    }
}
