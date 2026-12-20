package ch.brickinventoryapp.datacollection

import ch.brickinventoryapp.data.testing.TestApi
import ch.brickinventoryapp.dataapi.catalog.CatalogRepository
import ch.brickinventoryapp.datacollection.testing.testCatalogRepository
import ch.brickinventoryapp.model.local.StockKind
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The store belongs to server and session: after an account switch or on another
 * server the data of another account never appears offline. The vehicle is
 * CatalogRepository's metadata (compartment CATALOG_META) with a real test server; the
 * area comes from a variable instead of from the prefs. Area name and the old response store are
 * checked in core-data (CacheOwnerTest).
 *
 * Counter-checks (measured red as a patch):
 *   store-single-scope           uebernimm() without cleanOther() → red “whoever writes clears …”
 *   single-without-scope-comparison  in refreshSingle() the before/after comparison
 *                                removed → red “if the account changes during the fetch …”
 *   compartment-unsorted           a further compartment `PROBE` in Bestandsart → red
 *                                “the offline store knows exactly the classified compartments“
 */
class CacheAreaTest {

    /**
     * What lies on the device is classified by data class (`INVARIANTEN.md`,
     * „Daten auf dem Gerät“). A new compartment must be classified there before
     * this test is green again.
     */
    @Test
    fun `the offline store knows exactly the classified compartments`() {
        assertEquals(
            setOf(
                "SETS", "WANTED_LIST", "PARTS", "FIGURES", "MANUAL_PARTS", "MANUAL_FIGURES", "VOUCHERS",
                "PRICE_ALARMS", "STORAGE_LOCATIONS", "METRICS", "CATALOG_META", "VALUATION", "PARTS_VALUATION",
                "FIGURES_VALUATION", "PROFIT", "VALUE_HISTORY", "HOUSEHOLD", "HOUSEHOLD_MEMBERS"
            ),
            StockKind.entries.map { it.name }.toSet()
        )
    }

    private lateinit var server: MockWebServer
    private val stock = StorageInventory()
    private var areas = ArrayDeque<String?>()
    private var area: String? = "http://heim:3000\ntoken-a"

    /** One area per query from the queue, otherwise the fixed one. */
    private val source: suspend () -> String? = { if (areas.isEmpty()) area else areas.removeFirst() }

    private fun repo() = testCatalogRepository(TestApi.forTarget(server), testOfflineStore(stock, OutboxStorage(), source))

    private fun response(year: Int) =
        """{"success":true,"themes":[],"year_min":$year,"year_max":$year,"year_counts":[]}"""

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        val _ = runCatching { server.shutdown() }
    }

    private suspend fun fill(r: CatalogRepository, year: Int) {
        server.enqueue(TestApi.response(response(year)))
        assertTrue(r.refreshCatalogMeta() is Outcome.Success)
    }

    private suspend fun offlineYear(r: CatalogRepository): Int? {
        val _ = runCatching { server.shutdown() }
        return r.observeCatalogMeta().first().single?.yearMin
    }

    /** Die Bereiche, in denen etwas liegt. */
    private suspend fun occupied(vararg candidates: String) =
        candidates.filter { stock.read(it, StockKind.CATALOG_META).list.isNotEmpty() }

    @Test
    fun `the own account sees its data offline`() = runTest {
        val r = repo()
        fill(r, 1999)
        assertEquals(1999, offlineYear(r))
    }

    @Test
    fun `a different account sees nothing of the previous one offline`() = runTest {
        val r = repo()
        fill(r, 1999)
        area = "http://heim:3000\ntoken-b"
        assertEquals(null, offlineYear(r))
    }

    @Test
    fun `a different server sees nothing offline`() = runTest {
        val r = repo()
        fill(r, 1999)
        area = "https://anders.example\ntoken-a"
        assertEquals(null, offlineYear(r))
    }

    @Test
    fun `whoever writes clears the compartments of earlier accounts`() = runTest {
        val r = repo()
        val a = "http://heim:3000\ntoken-a"
        val b = "http://heim:3000\ntoken-b"
        fill(r, 1999)
        area = b
        fill(r, 2024)
        assertEquals("Only the current account's compartment stays", listOf(b), occupied(a, b))
        area = a
        assertEquals(null, offlineYear(r))
    }

    @Test
    fun `if the account changes during the fetch, nothing is stored`() = runTest {
        val r = repo()
        val a = "http://heim:3000\ntoken-a"
        val b = "http://heim:3000\ntoken-b"
        areas.addAll(listOf(a, b))
        fill(r, 1999)
        assertEquals("Stored despite the switch", emptyList<String>(), occupied(a, b))
    }

    @Test
    fun `without sign-in nothing is stored`() = runTest {
        area = null
        fill(repo(), 1999)
        area = "http://heim:3000\ntoken-a"
        assertEquals(null, offlineYear(repo()))
    }
}
