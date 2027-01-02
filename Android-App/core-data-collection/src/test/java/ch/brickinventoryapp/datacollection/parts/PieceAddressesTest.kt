package ch.brickinventoryapp.datacollection.parts

import ch.brickinventoryapp.datacollection.parts.testing.testMinifigsRepository
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.TestStore
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.LocationEntryView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.NO_COLOR
import ch.brickinventoryapp.model.domain.StockLocationView
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Parts and minifigures (PartsRepositoryImpl, MinifigsRepositoryImpl) against a test server: an edit of a manual
 * figure names the version it read and keeps the one the server returns, so the next edit does not overwrite a
 * newer change elsewhere; a part without color sends no color; the reads reach their addresses with the account
 * filter. Feature-parts checks the screens; this test checks what crosses the wire and what lands in the store.
 *
 * Counter-checks (by hand):
 *   A  adoptVersion without the store write → red „a figure edit sends the change as a step and keeps the new version“;
 *   F  `unit_price` of UpdateManualItemRequest sent as null again → red „a quantity step carries neither price nor condition“;
 *   B  updateMinifig computing `step` as `it - quantity` → red on the same test („quantity_delta“:2);
 *   C  addPart keeping the color name for NO_COLOR → red „a part without color sends no color“;
 *   D  getLocationStock sending an empty owner list as `owner=` → red „every read reaches its address“;
 *   E  refreshLocationStock marking no location as default (`preset` ignored) → red „the location supply …“.
 */
class PieceAddressesTest {

    private val bodies = mutableMapOf<String, String>()
    private val paths = PathServer().apply {
        priority = { _, path -> 200 to (bodies[path.substringBefore('?')] ?: """{"success":true}""") }
    }
    private val api = paths.onTick()
    private val store = TestStore()
    private val figures = testMinifigsRepository(api, store)
    private val parts = testPartsRepository(api)

    /** The body of the last entry; the list fetched after it has none. */
    private fun added() = paths.bodyBytes.last { it.isNotEmpty() }

    @After
    fun tearDown() {
        paths.checkReadIn()
        paths.server.shutdown()
    }

    @Test
    fun `a figure edit sends the change as a step and keeps the new version`() = runBlocking {
        bodies["/api/v2/minifigs/manual"] = """{"success":true,"figs":[{"fig_number":"sw0001","quantity":1,"user_id":3,"version":"v1"}]}"""
        bodies["/api/v2/minifigs/sw0001"] = """{"success":true,"version":"v2"}"""
        assertTrue(figures.refreshMinifigs() is Outcome.Success)
        assertTrue(paths.requests.containsAll(listOf("GET /api/v2/minifigs?source=set&changes=1", "GET /api/v2/minifigs/manual")))
        assertEquals(emptyList<Any>(), figures.observeMinifigs("").first().list)

        assertTrue(figures.updateMinifig("sw0001", 3, owner = 3) is Outcome.Success)
        assertEquals("PUT /api/v2/minifigs/sw0001?owner=3", paths.requests.last())
        assertEquals("""{"quantity":3,"quantity_delta":2}""", paths.bodyBytes.last())
        assertEquals("v2", figures.observeManualMinifigs(null).first().list.single().version)

        assertTrue(figures.deleteMinifig("sw0001", 3) is Outcome.Success)
        assertEquals("DELETE /api/v2/minifigs/sw0001?owner=3", paths.requests.last())
    }

    /** What is not in the body the server leaves alone; a null it would read as „clear“, a price as the newest purchase's. */
    @Test
    fun `a quantity step carries neither price nor condition`() = runBlocking {
        bodies["/api/v2/parts/manual"] =
            """{"success":true,"parts":[{"part_number":"3001","color_id":5,"quantity":4,"unit_price":9.0,"condition":"U","user_id":3}]}"""
        val shelf = testPartsRepository(api, store)
        assertTrue(shelf.refreshManualParts() is Outcome.Success)
        assertTrue(shelf.updatePart("3001", 5, 3, owner = 3) is Outcome.Success)
        assertEquals("PUT /api/v2/parts/3001/5?owner=3", paths.requests.last())
        assertEquals("""{"quantity":3,"quantity_delta":-1}""", paths.bodyBytes.last())
    }

    @Test
    fun `a part without color sends no color, a coloured one its name`() = runBlocking {
        bodies["/api/v2/parts"] = """{"success":true,"action":"added","part_number":"3001"}"""
        assertTrue(parts.addPart("3001", NO_COLOR, "Red", "C91A09", 2, null, null, null, "Box A") is Outcome.Success)
        assertFalse(added(), "Red" in added() || "C91A09" in added())
        parts.addPart("3001", 5, "Red", "C91A09", 2, Money(1000), Condition.NEW, 3, null)
        assertTrue(added(), "\"color_name\":\"Red\"" in added() && "\"unit_price\":0.1" in added())
        assertTrue(parts.deletePart("3001", 5, 3) is Outcome.Success)
        assertEquals("DELETE /api/v2/parts/3001/5?owner=3", paths.requests.last())
    }

    @Test
    fun `every read reaches its address`() = runBlocking {
        val own = AccountSelection.Own
        val reads = listOf(
            parts.getPartsStats(own), parts.getPartsFilterColors(own), parts.getPartsCategories(own), parts.getLocations(own),
            parts.getLocationStock(listOf(1, 2)), parts.getLocationStock(emptyList()), parts.deleteLocation(4),
            parts.getSetsWithPart("3001", 5, own), parts.getBrickColors(), figures.getMinifigStats(null),
            figures.getSetsWithMinifig("sw0001", own),
        )
        assertTrue("$reads", reads.all { it is Outcome.Success })
        assertEquals(
            listOf(
                "GET /api/v2/parts/stats?accounts=own", "GET /api/v2/parts/colors?accounts=own", "GET /api/v2/parts/categories?accounts=own",
                "GET /api/v2/storage?accounts=own", "GET /api/v2/storage/locations?owner=1,2", "GET /api/v2/storage/locations",
                "DELETE /api/v2/storage/locations/4", "GET /api/v2/parts/3001/5/sets?accounts=own", "GET /api/v2/parts/brick-colors",
                "GET /api/v2/minifigs/stats", "GET /api/v2/minifigs/sw0001/sets?accounts=own",
            ),
            paths.requests.map { it.replace("%2C", ",") },
        )
    }

    @Test
    fun `the location supply lands in the store with its default, its writes reach their addresses`() = runBlocking {
        val shelves = testPartsRepository(api, store)
        bodies["/api/v2/storage/locations"] = """{"success":true,"locations":[{"id":4,"user_id":1,"name":"Kiste A"},""" +
            """{"id":5,"user_id":1,"name":"Kiste B"}],"preset":{"id":4,"user_id":1,"name":"Kiste A"}}"""
        assertTrue(shelves.refreshLocationStock() is Outcome.Success)
        assertEquals(
            listOf(
                StockLocationView(LocationEntryView(id = 4, userId = 1, name = "Kiste A"), default = true),
                StockLocationView(LocationEntryView(id = 5, userId = 1, name = "Kiste B")),
            ),
            shelves.observeLocationStock().first().list,
        )

        bodies["/api/v2/storage/locations/5"] = """{"success":true,"location":{"id":5,"user_id":1,"name":"Regal"}}"""
        bodies["/api/v2/storage/default"] = """{"success":true,"preset":null}"""
        bodies["/api/v2/parts/3001/5/storage"] = """{"success":true,"storage":"Regal"}"""
        assertTrue(shelves.renameLocation(5, "Kiste B", "Regal") is Outcome.Success)
        assertTrue(shelves.setLocationDefault(null) is Outcome.Success)
        assertEquals("Regal", (shelves.setPartStorage("3001", 5, "Regal") as Outcome.Success).data)
        assertEquals(
            listOf("PUT /api/v2/storage/locations/5", "PUT /api/v2/storage/default", "PUT /api/v2/parts/3001/5/storage"),
            paths.requests.filter { it.startsWith("PUT") },
        )
    }
}
