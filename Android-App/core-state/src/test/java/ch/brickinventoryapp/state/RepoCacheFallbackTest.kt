package ch.brickinventoryapp.state

import ch.brickinventoryapp.data.testing.TestApi
import ch.brickinventoryapp.dataapi.catalog.CatalogRepository
import ch.brickinventoryapp.datacollection.testing.testCatalogRepository
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * Stale while revalidate: the store answers at once with what the server last said, the
 * refresh only reports — an error never replaces stored data, and nothing pretends to be fresh.
 * `OfflineStore.refreshSingle()` (Fetch.kt) with a real server (MockWebServer);
 * CatalogRepository's metadata is only the vehicle.
 *
 * Counter-checks (measured red as patches, :core-state:testDebugUnitTest):
 *   single-refresh-swallows-error  refreshSingle() reports success whatever the server said →
 *                                  red „a server error is reported …“, „a 404 …“, „an expired session …“
 *   single-refresh-stores-nothing  refreshSingle() without adopt() → red „the stored data is shown …“,
 *                                  „fresh data replaces …“
 */
class RepoCacheFallbackTest {

    private lateinit var server: MockWebServer
    private lateinit var repo: CatalogRepository

    private fun response(year: Int) =
        """{"success":true,"themes":[],"year_min":$year,"year_max":$year,"year_counts":[]}"""

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        repo = testCatalogRepository(TestApi.forTarget(server))
    }

    @After
    fun tearDown() {
        val _ = runCatching { server.shutdown() }
    }

    private suspend fun fill(year: Int = 1999) {
        server.enqueue(TestApi.response(response(year)))
        assertEquals(Outcome.Success(Unit), repo.refreshCatalogMeta())
    }

    private suspend fun storedYear() = repo.observeCatalogMeta().first().single?.yearMin

    @Test
    fun `the stored data is shown without asking the server, with the time it was stored`() = runTest {
        val before = System.currentTimeMillis()
        fill(1999)
        server.shutdown()
        val local = repo.observeCatalogMeta().first()
        assertEquals(1999, local.single?.yearMin)
        val state = local.state
        assertTrue("the time of storing, not null: $state", state != null && state in before..System.currentTimeMillis())
    }

    @Test
    fun `a server error is reported and leaves the stored data`() = runTest {
        fill()
        server.enqueue(MockResponse().setResponseCode(500))
        assertEquals(Outcome.Failure.Server(500), repo.refreshCatalogMeta())
        assertEquals(1999, storedYear())
    }

    @Test
    fun `a 404 is reported with the server's sentence`() = runTest {
        fill()
        server.enqueue(TestApi.response("""{"success":false,"error":"Nicht gefunden"}""", 404))
        val r = repo.refreshCatalogMeta()
        assertTrue("got: $r", r is Outcome.Failure && r.message == "Nicht gefunden")
        assertEquals(1999, storedYear())
    }

    @Test
    fun `an expired session is reported as rejected, so that the sign-out happens`() = runTest {
        fill()
        server.enqueue(MockResponse().setResponseCode(401))
        assertTrue(repo.refreshCatalogMeta() is Outcome.Failure.Rejected)
    }

    @Test
    fun `fresh data replaces the stored data`() = runTest {
        fill(1999)
        fill(2024)
        assertEquals(2024, storedYear())
    }

    @Test
    fun `without stored data a network error stays transient and the store empty`() = runTest {
        server.shutdown()
        val r = repo.refreshCatalogMeta()
        assertTrue("got: $r", r is Outcome.Failure && r.transient)
        assertNull(repo.observeCatalogMeta().first().state)
    }
}
