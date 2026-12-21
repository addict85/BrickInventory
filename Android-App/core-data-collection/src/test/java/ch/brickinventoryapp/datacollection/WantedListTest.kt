package ch.brickinventoryapp.datacollection

import ch.brickinventoryapp.datacollection.testing.testWantedRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The wishlist through WantedRepositoryImpl against a test server: the whole list lands in the store and the search
 * narrows it there; adding reports what the server says about a duplicate; deleting reaches the row's address.
 *
 * Counter-checks:
 *   A  observeWanted() without the search column → red „the list lands in the store …“ (both wishes found)
 *   B  createWantedItem() returning true instead of the server's was_new → red „adding a wish …“
 *   C  deleteWantedItem() without the owner → red „adding a wish …“ (the address lacks `owner_user_id=3`)
 */
class WantedListTest {

    private val bodies = mutableMapOf<String, String>()
    private val paths = PathServer().apply {
        priority = { _, path -> 200 to (bodies[path.substringBefore('?')] ?: """{"success":true}""") }
    }
    private val wanted = testWantedRepository(paths.onTick())

    @After
    fun tearDown() {
        paths.checkReadIn()
        paths.server.shutdown()
    }

    private fun item(number: String, name: String) =
        """{"theme_id":null,"set_number":"$number","condition":"N","created_at":"2026-12-01","user_id":3,"name":"$name",""" +
            """"year":2020,"num_parts":100,"image_url":null,"image_local":null,"market_price":null,"currency":"CHF",""" +
            """"owned":false,"alarm":null,"price_comparison_url":null}"""

    @Test
    fun `the list lands in the store and the search narrows it there`() = runBlocking {
        bodies["/api/v2/wanted"] = """{"success":true,"total":2,"page":1,"page_size":500,"item":[""" +
            item("10305-1", "Lion Knights' Castle") + "," + item("42115-1", "Lamborghini") + "]}"
        assertTrue(wanted.refreshWanted() is Outcome.Success)
        assertEquals(setOf("10305-1", "42115-1"), wanted.observeWanted(null, null, null).first().list.map { it.setNumber }.toSet())
        assertEquals(listOf("42115-1"), wanted.observeWanted("Lambo", null, null).first().list.map { it.setNumber })
    }

    @Test
    fun `adding a wish reports a duplicate, deleting reaches its address`() = runBlocking {
        bodies["/api/v2/wanted"] = """{"success":true,"was_new":false,"item":${item("10305-1", "Lion Knights' Castle")}}"""
        assertEquals(false, (wanted.createWantedItem("10305-1", Condition.NEW, 3) as Outcome.Success).data)
        assertTrue(paths.requests.last(), paths.requests.last().startsWith("POST /api/v2/wanted"))
        assertTrue(paths.bodyBytes.last(), "\"set_number\":\"10305-1\"" in paths.bodyBytes.last())

        assertTrue(wanted.deleteWantedItem("10305-1", Condition.NEW, 3) is Outcome.Success)
        assertEquals("DELETE /api/v2/wanted/10305-1/N?owner_user_id=3", paths.requests.last())
    }
}
