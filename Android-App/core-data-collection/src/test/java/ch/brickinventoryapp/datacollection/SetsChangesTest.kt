package ch.brickinventoryapp.datacollection

import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.LocalInventory
import ch.brickinventoryapp.offline.LocalRow
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The set gallery of 600 sets (ten pages) catches up with one request per refresh once it holds a cursor: a change
 * at the server costs one call to /sets/changes, and only the changed and removed rows are written.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   C  setsChangedSince() dropping r.removed → red "a removed set leaves the gallery"
 *
 * Counter-checks (not measured):
 *   A  refreshSets() back on refreshTagged (pages of 60) → red "one change costs one request" (ten page requests)
 *   B  wholeSetList() without changes = "1" → red "the first refresh fetches the pages and holds a cursor" (no
 *      cursor) and "one change costs one request" (the pages again)
 *   D  refreshByChanges() ignoring reset → red "a reset fetches the gallery whole again"
 */
class SetsChangesTest {

    private val area = "a"
    private val inner = StorageInventory()
    private var upserts = 0
    private var replaces = 0
    private val stock = object : LocalInventory by inner {
        override suspend fun applyRows(
            area: String,
            kind: StockKind,
            rows: List<LocalRow>,
            removed: List<String>,
            state: Long?,
            front: Boolean
        ) {
            upserts += rows.size + removed.size
            inner.applyRows(area, kind, rows, removed, state, front)
        }

        override suspend fun replace(area: String, kind: StockKind, rows: List<LocalRow>, state: Long?) {
            replaces++
            inner.replace(area, kind, rows, state)
        }
    }
    private val store = testOfflineStore(stock, OutboxStorage(), { area })
    private val paths = PathServer()
    private val sets = SetsRepositoryImpl(paths.onTick(), store, RetryPolicy.ONCE)

    /** What /sets/changes answers next; the default is "nothing changed". */
    private var changes = """{"success":true,"reset":false,"cursor":"2.abc","sets":[],"removed":[]}"""

    init {
        paths.priority = { _, path ->
            when {
                path.startsWith("/api/v2/sets/changes") -> 200 to changes
                path.startsWith("/api/v2/sets?") -> 200 to page(Regex("[?&]page=(\\d+)").find(path)!!.groupValues[1].toInt())
                else -> null
            }
        }
    }

    @After
    fun tearDown() = paths.server.shutdown()

    private fun set(i: Int, quantity: Int = 1) =
        """{"set_number":"$i-1","name":"Set $i","year":2020,"theme":"City","pieces":100,"minifigs":null,""" +
            """"quantity":$quantity,"image_url":null,"image_local":null,"added_at":null,"condition":"N","storage":null,""" +
            """"conditions":["N"],"max_purchase_price":null,"avg_purchase_price":null,"acq_count":1,"used_count":0,""" +
            """"instructions":[],"purchase_total":null,"tile_price":null,"tile_pnl_pct":null,"tile_source":null,""" +
            """"tile_value_total":null}"""

    private fun page(n: Int): String {
        val rows = ((n - 1) * PAGE until minOf(n * PAGE, TOTAL)).joinToString(",") { set(it) }
        return """{"success":true,"count":$PAGE,"total":$TOTAL,"sets":[$rows],"changes_cursor":"1.abc"}"""
    }

    private fun listRequests() = paths.requests.filter { it.contains("/api/v2/sets?") || it.contains("/api/v2/sets/changes") }

    private suspend fun stored() = store.read(Slots.SETS)!!.list

    @Test
    fun `the first refresh fetches the pages and holds a cursor`() = runBlocking {
        assertEquals(Outcome.Success(Unit), sets.refreshSets())
        assertEquals(TOTAL / PAGE, listRequests().size)
        assertTrue(listRequests().all { it.contains("changes=1") })
        assertEquals(TOTAL, stored().size)
        assertEquals("1.abc", store.tags.changesCursor(Slots.SETS, area))
    }

    @Test
    fun `one change costs one request and only the changed row is written`() = runBlocking {
        sets.refreshSets()
        paths.requests.clear()
        upserts = 0
        replaces = 0
        changes = """{"success":true,"reset":false,"cursor":"2.abc","sets":[${set(7, quantity = 3)}],"removed":[]}"""
        assertEquals(Outcome.Success(Unit), sets.refreshSets())
        assertEquals(listOf("GET /api/v2/sets/changes?since=1.abc"), listRequests())
        assertEquals(1, upserts)
        assertEquals(0, replaces)
        assertEquals(3, stored().single { it.setNumber == "7-1" }.quantity)
        assertEquals(TOTAL, stored().size)
        assertEquals("2.abc", store.tags.changesCursor(Slots.SETS, area))
    }

    @Test
    fun `a removed set leaves the gallery`() = runBlocking {
        sets.refreshSets()
        changes = """{"success":true,"reset":false,"cursor":"2.abc","sets":[],"removed":["3-1"]}"""
        sets.refreshSets()
        assertEquals(TOTAL - 1, stored().size)
        assertTrue(stored().none { it.setNumber == "3-1" })
    }

    @Test
    fun `a reset fetches the gallery whole again`() = runBlocking {
        sets.refreshSets()
        paths.requests.clear()
        changes = """{"success":true,"reset":true,"cursor":null,"sets":[],"removed":[]}"""
        sets.refreshSets()
        assertEquals(1 + TOTAL / PAGE, listRequests().size)
        assertEquals("1.abc", store.tags.changesCursor(Slots.SETS, area))
    }

    private companion object {
        const val TOTAL = 600
        const val PAGE = 60
    }
}
