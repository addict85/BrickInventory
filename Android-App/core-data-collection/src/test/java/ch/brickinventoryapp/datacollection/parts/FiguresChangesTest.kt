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
 * The list of minifigures from sets catches up with one request per refresh once it holds a cursor: a change at the
 * server costs one call to /minifigs/changes, and only the changed and removed rows are written. The server names a
 * removed group by its key (number trimmed, lower case), the stored row by its number as shown.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   C  Slots.FIGURES keyed by figNumber again → red "a removed group leaves the list" (" SW0003 " stays)
 *
 * Counter-checks (not measured):
 *   A  refreshMinifigs() back on refreshTagged → red "one change costs one request" (the whole list again)
 *   B  wholeFigureList() without changes = "1" → red "the first refresh holds a cursor"
 *   D  figuresChangedSince() without source = "set" → red "one change costs one request" (request without source)
 */
class FiguresChangesTest {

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
            if (kind == StockKind.FIGURES) upserts += rows.size + removed.size
            inner.applyRows(area, kind, rows, removed, state, front)
        }

        override suspend fun replace(area: String, kind: StockKind, rows: List<LocalRow>, state: Long?) {
            if (kind == StockKind.FIGURES) replaces++
            inner.replace(area, kind, rows, state)
        }
    }
    private val store = testOfflineStore(stock, OutboxStorage(), { area })
    private val paths = PathServer(
        "/api/v2/minifigs/manual" to """{"success":true,"total":0,"page":1,"page_size":0,"figs":[]}""",
    )
    private val figures = MinifigsRepositoryImpl(paths.onTick(), store, RetryPolicy.ONCE, BrickJson)

    /** What /minifigs/changes answers next; the default is "nothing changed". */
    private var changes = """{"success":true,"reset":false,"cursor":"2.abc","figs":[],"removed":[]}"""

    init {
        paths.priority = { _, path ->
            when {
                path.startsWith("/api/v2/minifigs/changes") -> 200 to changes
                path.startsWith("/api/v2/minifigs?") -> 200 to whole()
                else -> null
            }
        }
    }

    @After
    fun tearDown() = paths.server.shutdown()

    private fun fig(number: String, quantity: Int = 1) =
        """{"fig_number":"$number","fig_name":"Figur $number","quantity":$quantity,"total_quantity":$quantity,""" +
            """"image_url":null,"image_local":null,"conditions":["N"],"source":"set","set_number":"75000-1"}"""

    private fun whole(): String {
        val rows = (listOf(" SW0003 ") + (1..TOTAL - 1).map { "sw1$it" }).joinToString(",") { fig(it) }
        return """{"success":true,"total":$TOTAL,"figs":[$rows],"changes_cursor":"1.abc"}"""
    }

    private fun listRequests() =
        paths.requests.filter { it.contains("/api/v2/minifigs?") || it.contains("/api/v2/minifigs/changes") }

    private suspend fun stored() = store.read(Slots.FIGURES)!!.list

    @Test
    fun `the first refresh holds a cursor`() = runBlocking {
        assertEquals(Outcome.Success(Unit), figures.refreshMinifigs())
        assertEquals(1, listRequests().size)
        assertTrue(listRequests().single().contains("changes=1"))
        assertEquals(TOTAL, stored().size)
        assertEquals("1.abc", store.tags.changesCursor(Slots.FIGURES, area))
    }

    @Test
    fun `one change costs one request and only the changed row is written`() = runBlocking {
        figures.refreshMinifigs()
        paths.requests.clear()
        upserts = 0
        replaces = 0
        changes = """{"success":true,"reset":false,"cursor":"2.abc","figs":[${fig("sw17", quantity = 4)}],"removed":[]}"""
        assertEquals(Outcome.Success(Unit), figures.refreshMinifigs())
        assertEquals(listOf("GET /api/v2/minifigs/changes?since=1.abc&source=set"), listRequests())
        assertEquals(1, upserts)
        assertEquals(0, replaces)
        assertEquals(4, stored().single { it.figNumber == "sw17" }.totalQuantity)
        assertEquals(TOTAL, stored().size)
    }

    @Test
    fun `a removed group leaves the list`() = runBlocking {
        figures.refreshMinifigs()
        changes = """{"success":true,"reset":false,"cursor":"2.abc","figs":[],"removed":[{"fig_key":"sw0003","source":"set"}]}"""
        figures.refreshMinifigs()
        assertEquals(TOTAL - 1, stored().size)
        assertTrue(stored().none { it.figNumber == " SW0003 " })
    }

    private companion object {
        const val TOTAL = 300
    }
}
