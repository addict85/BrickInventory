package ch.brickinventoryapp.datacollection.parts

import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.model.json.BrickJson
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
 * The parts list of 20,000 rows catches up with one request per refresh once it holds a cursor: a change at the
 * server costs one call to /parts/changes, and only the changed and removed rows are written.
 *
 * Counter-checks (measured, each alone):
 *   C  OfflineStore.adoptChanges() writing the whole list → red "only the changed rows are written"
 *   D  Slots.PARTS keyed with isSpare again → red "a removed group leaves the list" (the row stays)
 *
 * Counter-checks (not measured):
 *   A  refreshParts() back on refreshTagged (pages of 500) → red "one change costs one request" (40 page requests)
 *   B  wholePartsList() without changes=1 (no cursor held) → red "the first refresh fetches the pages and holds a
 *      cursor" (no cursor) and "one change costs one request" (pages again)
 *   E  refreshByChanges() ignoring reset → red "a reset fetches the list whole again"
 */
class PartsChangesTest {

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
            if (kind == StockKind.PARTS) upserts += rows.size + removed.size
            inner.applyRows(area, kind, rows, removed, state, front)
        }

        override suspend fun replace(area: String, kind: StockKind, rows: List<LocalRow>, state: Long?) {
            // The manual parts list (its own slot, a few rows) is fetched whole beside it on every refresh.
            if (kind == StockKind.PARTS) replaces++
            inner.replace(area, kind, rows, state)
        }
    }
    private val store = testOfflineStore(stock, OutboxStorage(), { area })
    private val paths = PathServer(
        "/api/v2/parts/manual" to """{"success":true,"total":0,"page":1,"page_size":0,"parts":[]}""",
    )
    private val parts = PartsRepositoryImpl(paths.onTick(), store, RetryPolicy.ONCE, BrickJson)

    /** What /parts/changes answers next; the default is "nothing changed". */
    private var changes = """{"success":true,"reset":false,"cursor":"2.abc","parts":[],"removed":[]}"""

    init {
        paths.priority = { _, path ->
            when {
                path.startsWith("/api/v2/parts/changes") -> 200 to changes
                path.startsWith("/api/v2/parts?") -> 200 to page(Regex("[?&]page=(\\d+)").find(path)!!.groupValues[1].toInt())
                else -> null
            }
        }
    }

    @After
    fun tearDown() = paths.server.shutdown()

    private fun part(i: Int, quantity: Int = 1) =
        """{"part_number":"p$i","bl_part_number":"p$i","part_name":"Teil $i","color_id":5,"color_name":"Rot",""" +
            """"color_hex":"C91A09","image_url":null,"total_quantity":$quantity,"is_spare":false,"category_name":null,"image_local":null}"""

    private fun page(n: Int): String {
        val rows = ((n - 1) * PAGE until minOf(n * PAGE, TOTAL)).joinToString(",") { part(it) }
        return """{"source":"summary","success":true,"total":$TOTAL,"page":$n,"page_size":$PAGE,"parts":[$rows],""" +
            """"changes_cursor":"1.abc"}"""
    }

    private fun listRequests() = paths.requests.filter { it.contains("/api/v2/parts?") || it.contains("/api/v2/parts/changes") }

    private suspend fun stored() = store.read(Slots.PARTS)!!.list

    @Test
    fun `the first refresh fetches the pages and holds a cursor`() = runBlocking {
        assertEquals(Outcome.Success(Unit), parts.refreshParts())
        assertEquals(TOTAL / PAGE, listRequests().size)
        assertTrue(listRequests().all { it.contains("changes=1") })
        assertEquals(TOTAL, stored().size)
        assertEquals("1.abc", store.tags.changesCursor(Slots.PARTS, area))
    }

    @Test
    fun `one change costs one request and only the changed rows are written`() = runBlocking {
        parts.refreshParts()
        paths.requests.clear()
        upserts = 0
        replaces = 0
        changes = """{"success":true,"reset":false,"cursor":"2.abc","parts":[${part(7, quantity = 9)}],"removed":[]}"""
        assertEquals(Outcome.Success(Unit), parts.refreshParts())
        assertEquals(listOf("GET /api/v2/parts/changes?since=1.abc"), listRequests())
        assertEquals(1, upserts)
        assertEquals(0, replaces)
        assertEquals(9, stored().single { it.partNumber == "p7" }.totalQuantity)
        assertEquals(TOTAL, stored().size)
        assertEquals("2.abc", store.tags.changesCursor(Slots.PARTS, area))
    }

    @Test
    fun `a removed group leaves the list`() = runBlocking {
        parts.refreshParts()
        changes = """{"success":true,"reset":false,"cursor":"2.abc","parts":[],"removed":[{"bl_part_number":"p3","color_id":5}]}"""
        parts.refreshParts()
        assertEquals(TOTAL - 1, stored().size)
        assertTrue(stored().none { it.partNumber == "p3" })
    }

    @Test
    fun `a reset fetches the list whole again`() = runBlocking {
        parts.refreshParts()
        paths.requests.clear()
        changes = """{"success":true,"reset":true,"cursor":null,"parts":[],"removed":[]}"""
        parts.refreshParts()
        assertEquals(1 + TOTAL / PAGE, listRequests().size)
        assertEquals("1.abc", store.tags.changesCursor(Slots.PARTS, area))
    }

    private companion object {
        const val TOTAL = 20_000
        const val PAGE = 500
    }
}
