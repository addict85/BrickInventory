package ch.brickinventoryapp.contract

import ch.brickinventoryapp.contract.mapping.asTilePrice
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.mapping.historyView
import ch.brickinventoryapp.contract.testing.testGuestAcquisition
import ch.brickinventoryapp.contract.testing.testGuestComponent
import ch.brickinventoryapp.contract.testing.testGuestComponentResponse
import ch.brickinventoryapp.contract.testing.testGuestComponentResponseSetsEntry
import ch.brickinventoryapp.contract.testing.testGuestFinanceOverviewResponse
import ch.brickinventoryapp.contract.testing.testGuestFinanceOverviewResponseCards
import ch.brickinventoryapp.contract.testing.testGuestManualMinifig
import ch.brickinventoryapp.contract.testing.testGuestManualPart
import ch.brickinventoryapp.contract.testing.testGuestMinifig
import ch.brickinventoryapp.contract.testing.testGuestPart
import ch.brickinventoryapp.contract.testing.testGuestPartsStatsResponseStats
import ch.brickinventoryapp.contract.testing.testGuestPriceHistoryResponse
import ch.brickinventoryapp.contract.testing.testGuestPriceHistoryResponseByConditionN
import ch.brickinventoryapp.contract.testing.testGuestPriceHistoryResponseByConditionU
import ch.brickinventoryapp.contract.testing.testGuestSet
import ch.brickinventoryapp.contract.testing.testGuestStatsResponseStats
import ch.brickinventoryapp.contract.testing.testGuestValuationAcquisition
import ch.brickinventoryapp.contract.testing.testGuestValuationMinifig
import ch.brickinventoryapp.contract.testing.testGuestValuationMinifigsResponse
import ch.brickinventoryapp.contract.testing.testGuestValuationPart
import ch.brickinventoryapp.contract.testing.testGuestValuationPartsResponse
import ch.brickinventoryapp.contract.testing.testGuestValuationSet
import ch.brickinventoryapp.contract.testing.testGuestValuationSetsResponse
import ch.brickinventoryapp.contract.testing.testGuestWanted
import ch.brickinventoryapp.contract.testing.testGuestWantedDetailResponse
import ch.brickinventoryapp.contract.testing.testGuestWantedDetailResponseByConditionU
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.Origin
import ch.brickinventoryapp.model.domain.TilePrice
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The guest's answers become the owner's views: the newer owner fields where the server sends them, the older
 * guest fields where an older server only has those, hidden purchase figures stay null, and rows without an
 * entry id get one from their place, so the owner's row keys stay apart.
 *
 * Counter-checks (15.12.2026, each alone, then reverted):
 *   A  local()/foreign() taking only imageLocal/imageUrl → red „an older server's single image …“
 *   B  GuestPart.asView() with totalQuantity as sent (0 from an older server) → red „an older server's part …“
 *   C  the overview mapping's costBasis ?: Money.NULL → red „hidden purchase figures stay null …“
 *   D  GuestValuationPartsResponse.asView() without the position as id → red „rows without an entry id …“
 *   E  history() taking the used condition first → red „the history's P&L …“
 */
class GuestMappingsTest {

    @Test
    fun `an older server's single image becomes the owner's local or foreign image`() {
        val own = testGuestSet(setNumber = "1-1", image = "/images/sets/1-1.jpg").asView()
        val foreign = testGuestSet(setNumber = "2-1", image = "https://cdn.example/2-1.jpg").asView()
        val newer = testGuestSet(setNumber = "3-1", image = "/x.jpg", imageLocal = "/images/sets/3-1_thumb.jpg").asView()
        assertEquals("/images/sets/1-1.jpg" to null, own.imageLocal to own.imageUrl)
        assertEquals(null to "https://cdn.example/2-1.jpg", foreign.imageLocal to foreign.imageUrl)
        assertEquals("/images/sets/3-1_thumb.jpg", newer.imageLocal)
        val minifig = testGuestMinifig(figNumber = "sw1", image = "/images/figs/sw1.png", source = "manual").asView()
        assertEquals("/images/figs/sw1.png" to Origin.MANUAL, minifig.imageLocal to minifig.source)
    }

    @Test
    fun `the tile takes the owner's tile price, an older server's market price instead`() {
        assertEquals(
            TilePrice(Money.from(10.0), 5.0, "purchase"),
            testGuestSet(tilePrice = 10.0, tilePnlPct = 5.0, tileSource = "purchase").asTilePrice()
        )
        assertEquals(TilePrice(Money.from(99.5), 12.5, "market"), testGuestSet(marketPrice = 99.5, pnlPercent = 12.5).asTilePrice())
    }

    @Test
    fun `an older server's part counts its quantity, the counters add single and set parts`() {
        assertEquals(7, testGuestPart(partNumber = "3001", quantity = 7).asView().totalQuantity)
        assertEquals(9, testGuestPart(partNumber = "3001", quantity = 7, totalQuantity = 9).asView().totalQuantity)
        val stats = testGuestPartsStatsResponseStats(uniqueParts = 2, uniqueColors = 1, totalParts = 10, manualParts = 3).asView()
        assertEquals(Triple(13, 10, 3), Triple(stats.partsTotal, stats.partsFromSets, stats.partsSingle))
        val all = testGuestStatsResponseStats(totalSets = 2, totalParts = 13, setParts = 10, manualParts = 3).asView()
        assertEquals(10 to 3, all.partsFromSets to all.partsSingle)
    }

    @Test
    fun `hidden purchase figures stay null, market figures come through`() {
        val o = testGuestFinanceOverviewResponse(
            currency = "CHF",
            cards = testGuestFinanceOverviewResponseCards(marketValue = 120.5)
        ).asView()
        assertEquals(Money.from(120.5), o.cards.marketValue)
        assertNull(o.cards.costBasis)
        assertNull(o.cards.pnlAmount)
        assertEquals(CurrencyCode.CHF, o.currency)
        val set = testGuestValuationSet(setNumber = "1-1", valueTotal = 50.0, conditions = listOf("N", "U")).asView()
        assertEquals(Money.from(50.0) to null, set.valueTotal to set.purchasePrice)
        assertEquals(true, set.mixed)
        val purchase = testGuestAcquisition(condition = "U", quantity = 2, purchasePrice = null).asView(4)
        assertEquals(Triple(4, Condition.USED, null), Triple(purchase.id, purchase.condition, purchase.purchasePrice))
    }

    @Test
    fun `rows without an entry id get one from their place`() {
        val parts = testGuestValuationPartsResponse(
            currency = "CHF",
            parts = listOf(
                testGuestValuationPart(partNumber = "a"),
                testGuestValuationPart(partNumber = "b", acquisitions = listOf(testGuestValuationAcquisition()))
            ),
        ).asView()
        assertEquals(listOf(1, 2), parts.parts.map { it.id })
        assertEquals(1, parts.parts[1].acquisitions.size)
        val figs = testGuestValuationMinifigsResponse(
            figs = listOf(testGuestValuationMinifig(figNumber = "x"), testGuestValuationMinifig(figNumber = "y"))
        ).asView()
        assertEquals(listOf(1, 2), figs.figs.map { it.id })
        val sets = testGuestValuationSetsResponse(sets = listOf(testGuestValuationSet(setNumber = "1-1"))).asView()
        assertEquals(listOf("1-1"), sets.sets.map { it.setNumber })
        assertEquals("3001", testGuestManualPart(partNumber = "3001", conditions = listOf("N")).asView().partNumber)
        assertEquals("sw1", testGuestManualMinifig(figNumber = "sw1").asView().figNumber)
    }

    @Test
    fun `the history's P&L and purchase line read the condition held, new first`() {
        val h = testGuestPriceHistoryResponse(
            currency = "CHF",
            byCondition = GuestPriceHistoryResponseByCondition(
                n = testGuestPriceHistoryResponseByConditionN(marketPrice = 10.0, purchasePrice = 8.0, pnlPercent = 25.0),
                u = testGuestPriceHistoryResponseByConditionU(marketPrice = 6.0, purchasePrice = 5.0, pnlPercent = 20.0),
            ),
        ).asView()
        assertEquals(25.0 to Money.from(8.0), h.pnlPercent to h.purchasePrice)
        val wanted = testGuestWantedDetailResponse(
            currency = "CHF",
            byCondition = GuestWantedDetailResponseByCondition(u = testGuestWantedDetailResponseByConditionU(marketPrice = 30.0)),
        ).historyView()
        assertEquals(Money.from(30.0), wanted.byCondition.used?.marketPrice)
    }

    @Test
    fun `a wishlist entry and a part's sets read as the owner's`() {
        val w = testGuestWanted(setNumber = "75313-1", condition = "U", pieces = 6785, marketPrice = 799.0).asView("CHF")
        assertEquals(Triple(Condition.USED, 6785, CurrencyCode.CHF), Triple(w.condition, w.numParts, w.currency))
        val usage = testGuestComponentResponse(
            item = testGuestComponent(number = "3001", quantity = 4, image = "/images/parts/3001.png"),
            sets = listOf(testGuestComponentResponseSetsEntry(setNumber = "1-1", name = "Haus", quantity = 2)),
        ).asView()
        assertEquals(4 to "/images/parts/3001.png", usage.header?.totalQuantity to usage.header?.imageLocal)
        assertEquals("Haus", usage.sets.single().setName)
    }
}
