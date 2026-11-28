package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.ChartAxis
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.GainRowView
import ch.brickinventoryapp.model.domain.GainSumsView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.PeriodHistory
import ch.brickinventoryapp.model.domain.PricePoint
import ch.brickinventoryapp.model.domain.ProfitView
import ch.brickinventoryapp.model.domain.SumsView
import ch.brickinventoryapp.model.domain.ValuationPurchaseView
import ch.brickinventoryapp.model.domain.ValuationSetView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.ValueHistoryView
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant

/**
 * The finance tab's read models live in the store: every field survives its row, amounts to the
 * ten-thousandth, and one period of the history replaces only itself.
 *
 * Counter-checks (counter-checks/, :core-offline:testDebugUnitTest):
 *   finance-row-prices-swapped   in FinanceRows.profit() current and baseline price swapped →
 *                                red „every field of the finance compartments …“
 *   history-replaces-all-periods adoptOne() writes only the new row → red „a period replaces only itself“
 */
class FinanceRowsTest {

    private fun <T : Any> round(domain: Domain<T>, value: T): T = domain.form.decode(BrickJson, domain.form.encode(BrickJson, value))

    private fun m(v: Long) = Money(v)
    private val purchase = ValuationPurchaseView(id = 4, condition = Condition.USED, quantity = 2, purchasePrice = m(15_000),
        avgPrice = m(25_000), totalAvg = "5,00", valueTotal = m(50_000), pnlPct = "+3%", pnlPercent = 3.0,
        createdAt = Instant.parse("2026-01-01T08:00:00Z"))

    private val valuation = ValuationView(currency = CurrencyCode.CHF, condition = Condition.USED, cacheTtlHours = 12,
        purchasePricesForeignCurrency = 2, totals = SumsView("1.00", "2.00", "3.00"), sets = listOf(ValuationSetView(
            setNumber = "75192-1", addedAt = Instant.parse("2025-12-24T18:00:00Z"), name = "Falke", year = 2017, quantity = 2,
            imageLocal = "l", imageUrl = "u", avgPrice = m(8_000_123), qtyAvgPrice = m(16_000_246), totalQtyAvg = "1600.02",
            totalAvg = "800.01", valueTotal = m(16_000_000), pnlPercent = 12.5, purchasePrice = m(7_000_000), noPrice = true,
            acquisitions = listOf(purchase), mixed = true, error = "kein Preis")))

    private val profit = ProfitView(currency = CurrencyCode.EUR,
        totals = GainSumsView(purchase = "700.00", current = "800.00", pnlPct = "+14%", pnlPercent = 14.3,
            purchasePricesForeignCurrency = 1, grandTotal = "900.00", positions = 3, positionsValued = 2,
            positionsWithoutMarketPrice = 1, positionsWithoutPurchasePrice = 4, basisCostBasis = "a", basisMarketValue = "b",
            basisPnlAmount = "c", withoutMarketPriceCostBasis = "d", withoutPurchasePriceMarketValue = "e"),
        sets = listOf(GainRowView(setNumber = "75192-1", quantity = 2, currentPrice = m(8_000_000), baselinePrice = m(7_000_000),
            pnlPct = "+14%", baselinePnlPct = "+10%", pnlAmount = m(1_000_000), pnlPercent = 14.3, baselinePnlPercent = 10.0,
            tilePrice = m(8_125_000), tilePnlPct = 16.1, tileSource = "bricklink")))

    private val parts = PartsValuationView(currency = CurrencyCode.CHF, totalValue = "1.50", purchasePricesForeignCurrency = 3,
        parts = listOf(ManualPartView(id = 5, partNumber = "3001", colorId = 5, quantity = 3, valueTotal = m(15_000),
            acquisitions = listOf(purchase), storage = "Regal")))

    private val figures = FiguresValuationView(currency = CurrencyCode.EUR, totalValue = "5.00", purchasePricesForeignCurrency = 1,
        figs = listOf(ManualMinifigView(id = 6, figNumber = "sw0002", figName = "Leia", quantity = 1, avgPrice = m(50_000))))

    private fun history(period: String, change: Double) = PeriodHistory(period, ValueHistoryView(CurrencyCode.CHF, change,
        points = listOf(PricePoint("1.1.", m(1_234_567), 0.25)), yAxis = listOf(ChartAxis("100", m(1_000_000), 0.5)),
        days = listOf("2026-01-01")))

    @Test
    fun `every field of the finance compartments survives the store`() {
        assertEquals(valuation, round(Slots.VALUATION, valuation))
        assertEquals(profit, round(Slots.PROFIT, profit))
        assertEquals(parts, round(Slots.PARTS_VALUATION, parts))
        assertEquals(figures, round(Slots.FIGURES_VALUATION, figures))
        assertEquals(history("week", 1.5), round(Slots.VALUE_HISTORY, history("week", 1.5)))
    }

    @Test
    fun `a period replaces only itself`() = runBlocking {
        val store = OfflineStore(StorageInventory(), OutboxStorage(), { "a" })
        store.adoptOne(Slots.VALUE_HISTORY, history("week", 1.0), "a")
        store.adoptOne(Slots.VALUE_HISTORY, history("month", 2.0), "a")
        store.adoptOne(Slots.VALUE_HISTORY, history("week", 3.0), "a")
        val stored = store.observe(Slots.VALUE_HISTORY).first().list.associate { it.period to it.history.changePercent }
        assertEquals(mapOf("month" to 2.0, "week" to 3.0), stored)
    }
}
