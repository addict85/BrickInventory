package ch.brickinventoryapp.finances

import ch.brickinventoryapp.contract.FigsValuationResponse
import ch.brickinventoryapp.contract.FinanceOverviewResponse
import ch.brickinventoryapp.contract.PartsValuationResponse
import ch.brickinventoryapp.contract.PriceHistoryResponse
import ch.brickinventoryapp.contract.ValuationResponse
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.decodeCompleted
import ch.brickinventoryapp.contract.testing.testVoucher
import ch.brickinventoryapp.finances.ui.voucherSum
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.uiinventory.finances.minifigRows
import ch.brickinventoryapp.uiinventory.finances.partRows
import ch.brickinventoryapp.uiinventory.finances.setRows
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.math.BigDecimal
import java.time.Instant

/**
 * The finances page shows the server's number fields (value_total, pnl_percent, the overview's
 * cards) as they come. The text fields in the test data deliberately carry different values: if
 * the app reads them, the test turns red.
 *
 * Counter-checks:
 *   A  in setRows() `value = acq?.valueTotal ?: s.valueTotal` replaced
 *      with `acq?.totalAvg?.toDoubleOrNull()` → red “every entry shows
 *      its own value and its P&L as a number” (999.99 instead of 240.67)
 *   D  in voucherSum() `distinct().singleOrNull()` replaced with `firstOrNull()`
 *      → red “vouchers in two currencies give no sum”
 *   E  (01.12.2026) setRows() without `purchaseTotal` from the server, the row multiplying itself again
 *      → red “the purchase total is the server's …” (100.01 expected, 100.0 computed)
 *   overview-cards-swapped (patch): in FinanceOverviewResponse.asView() cost basis and total paid
 *      swapped → red “the overview's numbers arrive unchanged”
 */
class FinanceNumbersTest {

    private val valuationLoad = decodeCompleted(
        ValuationResponse.serializer(),
        """{
        "success": true, "currency": "CHF", "cache_ttl_hours": 12, "foreign_currency_purchases": 1,
        "totals": {"min": "0.10", "avg": "0.10", "max": "0.10", "qty_avg": "0.10"},
        "sets": [
          {"set_number": "10294-1", "quantity": 2, "total_avg": "999.99", "value_total": 481.34,
           "purchase_price": 150.0, "pnl_percent": 60.4,
           "acquisitions": [
             {"id": 7, "condition": "N", "quantity": 1, "purchase_price": 100.0, "total_avg": "999.99",
              "value_total": 240.67, "pnl_pct": "-50.0", "pnl_percent": 140.7},
             {"id": 8, "condition": "U", "quantity": 1, "purchase_price": 200.0, "total_avg": "999.99",
              "value_total": 240.67, "pnl_pct": "-50.0", "pnl_percent": 20.3}]},
          {"set_number": "75192-1", "quantity": 1, "total_avg": "999.99", "value_total": 812.5,
           "purchase_price": 700.0, "pnl_percent": 16.1, "acquisitions": []}
        ]}"""
    ).asView()

    @Test
    fun `every acquisition shows its own value and its P&L as a number`() {
        assertEquals(12, valuationLoad.cacheTtlHours)
        val rows = setRows(valuationLoad.sets).map { it.second }
        assertEquals(listOf("10294-1#7", "10294-1#8", "75192-1#0"), rows.map { it.key })
        assertEquals(listOf(240.67, 240.67, 812.5).map { Money.from(it) }, rows.map { it.value })
        assertEquals(listOf(140.7, 20.3, 16.1), rows.map { it.pnlPercent })
        assertEquals(listOf(100.0, 200.0, 700.0).map { Money.from(it) }, rows.map { it.purchasePrice })
        assertEquals(listOf(Condition.NEW, Condition.USED, null), rows.map { it.condition })
    }

    @Test
    fun `parts and figures read the same number fields`() {
        val parts = decodeCompleted(
            PartsValuationResponse.serializer(),
            """{
            "success": true, "total_value": "0.20", "foreign_currency_purchases": 2,
            "parts": [{"id": 3, "part_number": "3001", "quantity": 4, "display_value": "999.99",
                       "value_total": 1.2, "purchase_price": 0.25, "pnl_pct": "-50.0", "pnl_percent": 20.0}]}"""
        ).asView()
        val figures = decodeCompleted(
            FigsValuationResponse.serializer(),
            """{
            "success": true, "total_value": "0.00", "foreign_currency_purchases": 1,
            "figs": [{"id": 5, "fig_number": "sw0001", "display_value": "999.99", "value_total": 30.0,
                      "acquisitions": [{"id": 9, "condition": "U", "quantity": 1, "purchase_price": 20.0,
                                        "value_total": 30.0, "pnl_percent": 50.0}]}]}"""
        ).asView()
        val t = partRows(parts.parts).single().second
        assertEquals(Money.from(1.2), t.value)
        assertEquals(20.0, t.pnlPercent!!, 0.0)
        assertEquals(Money.from(0.25), t.purchasePrice)
        val f = minifigRows(figures.figs).single().second
        assertEquals("fig_5#9", f.key)
        assertEquals(Money.from(30.0), f.value)
        assertEquals(50.0, f.pnlPercent!!, 0.0)
        assertEquals(Money.from(20.0), f.purchasePrice)
    }

    @Test
    fun `the overview's numbers arrive unchanged`() {
        val o = decodeCompleted(
            FinanceOverviewResponse.serializer(),
            """{"success": true, "as_of": "2026-11-28T10:00:00.000Z",
            "currency": "CHF", "prices_oldest_at": "2026-11-26T06:00:00.000Z",
            "cards": {"cost_basis": 1500.0, "market_value": 1712.4, "pnl_amount": 212.4, "pnl_percent": 14.2,
                      "total_paid": 1680.0, "total_market_value": 1719.9, "cost_partial": true, "value_partial": true},
            "positions": {"total": 3, "valued": 2, "without_market_price": 1, "without_purchase_price": 0,
                          "estimated_purchase_prices": 2, "foreign_currency_purchases": 4},
            "excluded": {"without_market_price_cost": 180.0, "without_purchase_price_value": 7.5},
            "price_range": {"min": 1600.0, "avg": 1712.4, "max": 1840.0},
            "chart": {"period": "max", "resolution": "month", "enough_history": true,
                      "points": [{"date": "2026-09-04", "value": 1700.0, "x_frac": 0.0, "y_frac": 0.4}],
                      "x_ticks": [{"date": "2026-10-01", "x_frac": 0.32, "label_kind": "month"}],
                      "y_ticks": [{"value": 1500.0, "frac": 0.0}], "reference_line": {"value": 1500.0, "frac": 0.0},
                      "change": {"percent": 0.73, "since": "2026-09-04", "from": 1700.0, "to": 1712.4}}}"""
        ).asView()
        val c = o.cards
        assertEquals(
            listOf(1500.0, 1712.4, 212.4, 1680.0, 1719.9).map { Money.from(it) },
            listOf(c.costBasis, c.marketValue, c.pnlAmount, c.totalPaid, c.totalMarketValue)
        )
        assertEquals(14.2, c.pnlPercent!!, 0.0)
        assertEquals(
            listOf(3, 2, 1, 0, 2, 4),
            o.positions.let {
                listOf(
                    it.total,
                    it.valued,
                    it.withoutMarketPrice,
                    it.withoutPurchasePrice,
                    it.estimatedPurchasePrices,
                    it.foreignCurrencyPurchases
                )
            }
        )
        assertEquals(Money.from(7.5), o.excluded.withoutPurchasePriceValue)
        assertEquals(Money.from(1712.4), o.priceRange!!.avg)
        assertEquals(true, o.chart.monthly)
        assertEquals(true, o.chart.xTicks.single().monthly)
        assertEquals(0.73, o.chart.change!!.percent, 0.0)
        assertEquals(Instant.parse("2026-11-26T06:00:00Z"), o.pricesOldestAt)
    }

    @Test
    fun `the price history delivers the P&L as a number`() {
        val h = decodeCompleted(
            PriceHistoryResponse.serializer(),
            """{"success": true, "pnl_pct": "-50.0", "pnl_percent": 16.1}"""
        )
        assertEquals(16.1, h.pnlPercent!!, 0.0)
    }

    @Test
    fun `vouchers in two currencies give no sum`() {
        val chf = listOf(
            testVoucher(id = 1, amount = 0.1, currency = CurrencyCode.CHF),
            testVoucher(id = 2, amount = 0.2, currency = CurrencyCode.CHF)
        ).map {
            it.asView()
        }
        assertEquals(BigDecimal("0.30") to CurrencyCode.CHF, voucherSum(chf))
        assertNull(voucherSum(chf + testVoucher(id = 3, amount = 5.0, currency = CurrencyCode("EUR")).asView()))
        assertNull(voucherSum(emptyList()))
    }

    /**
     * Purchase and market value both stand for the whole row, and both come from the server: the test
     * data's total deliberately differs from unit × quantity, so a row that multiplies turns red.
     */
    @Test
    fun `the purchase total is the server's, not unit times quantity`() {
        val v = decodeCompleted(
            ValuationResponse.serializer(),
            """{"success": true, "currency": "CHF",
            "sets": [{"set_number": "10294-1", "quantity": 2, "value_total": 899.9, "purchase_price": 50.0,
                      "purchase_total": 100.01, "acquisitions": []}]}"""
        ).asView()
        assertEquals(Money.from(100.01), setRows(v.sets).single().second.purchaseTotal)
        assertNull(setRows(v.sets.map { it.copy(purchaseTotal = null) }).single().second.purchaseTotal)
    }
}
