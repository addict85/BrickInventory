package ch.brickinventoryapp.data

import ch.brickinventoryapp.data.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.data.parts.MinifigsRepositoryImpl
import ch.brickinventoryapp.data.parts.PartsRepositoryImpl
import ch.brickinventoryapp.data.testing.PathServer
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.PartInventory
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.model.domain.Recorded
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Parts and figure repository return domain values: a `success: false` from the server
 * is a refusal (its sentence it sends with an error status), the stock of the parts list is filed per requested part.
 *
 * Counter-checks (measured red as patches):
 *   parts-rejection-as-success      createLocation() maps without zugesagt → red “a success false …”
 *   parts-stock-wrong-key  getOwnedParts() looks for „nummer-farbe“ → red “the stock …”
 *   figure-captured-without-price-state    addMinifig() leaves out priceFromCondition → red “adding a figure …”
 */
class PartsSlotValuesTest {

    @Volatile private var area: String? = "a"
    private val store = testOfflineStore(StorageInventory(), OutboxStorage(), { area })
    private val paths = PathServer(
        "/api/v2/storage/locations" to """{"success":false}""",
        "/api/v2/parts/owned" to """{"success":true,"holding":{"3001|5":{"total":7,"loose":2}}}""",
        "/api/v2/minifigs" to """{"success":true,"action":"added","fig_number":"sw0001","price_from_condition":"U"}""",
    )
    private val api = paths.onTick()
    private val parts = PartsRepositoryImpl(api, store, RetryPolicy.ONCE, BrickJson)
    private val figures = MinifigsRepositoryImpl(api, store, RetryPolicy.ONCE, BrickJson)

    @After
    fun tearDown() = paths.server.shutdown()

    @Test
    fun `a success false is a refusal`() = runBlocking {
        assertEquals(Outcome.Failure.Refusal(), parts.createLocation("Keller"))
    }

    @Test
    fun `the stock is listed per requested part, what is missing has no entry`() = runBlocking {
        val r = parts.getOwnedParts(listOf(PartialKey("3001", 5), PartialKey("3002", 1)))
        assertEquals(Outcome.Success(mapOf(PartialKey("3001", 5) to PartInventory(total = 7, loose = 2))), r)
    }

    @Test
    fun `adding a figure reports new and the state of the purchase price`() = runBlocking {
        val r = figures.addMinifig("sw0001")
        assertEquals(Outcome.Success(Recorded(created = true, number = "sw0001", priceFromState = Condition.USED)), r)
    }
}
