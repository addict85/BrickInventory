package ch.brickinventoryapp.contract

import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.testFinanceOverviewResponse
import ch.brickinventoryapp.contract.testing.testGuestPriceHistoryResponse
import ch.brickinventoryapp.contract.testing.testPriceHistoryResponse
import ch.brickinventoryapp.model.domain.PriceService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Whose prices the app names beside an amount.
 *
 * Counter-check: in PriceService.from() the unknown service read as BrickLink → red „a service this app does not
 * know …“; the mapping of the guest's history without the service → red „every price answer …“;
 * the overview mapping without the older service → red „a history from before a switch …“.
 */
class PriceServiceTest {

    @Test
    fun `every price answer hands on its service`() {
        assertEquals(PriceService.BRICKOWL, testFinanceOverviewResponse(priceService = "brickowl").asView().priceService)
        assertEquals(PriceService.BRICKOWL, testPriceHistoryResponse(priceService = "brickowl").asView().priceService)
        assertEquals(PriceService.BRICKOWL, testGuestPriceHistoryResponse(priceService = "brickowl").asView().priceService)
    }

    @Test
    fun `a history from before a switch names the older service too`() {
        val older = PriceService.BRICKLINK
        assertEquals(older, testFinanceOverviewResponse(olderPriceService = "bricklink").asView().olderPriceService)
        assertEquals(older, testPriceHistoryResponse(olderPriceService = "bricklink").asView().olderPriceService)
        assertEquals(older, testGuestPriceHistoryResponse(olderPriceService = "bricklink").asView().olderPriceService)
        assertNull(testPriceHistoryResponse(priceService = "brickowl").asView().olderPriceService)
    }

    @Test
    fun `a server from before the choice has BrickLink's prices`() {
        assertEquals(PriceService.BRICKLINK, PriceService.from(""))
    }

    @Test
    fun `a service this app does not know stays unnamed`() {
        assertNull(PriceService.from("another"))
    }
}
