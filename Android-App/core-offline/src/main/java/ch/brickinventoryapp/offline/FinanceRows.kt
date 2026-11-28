package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.ChartAxis
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.GainRowView
import ch.brickinventoryapp.model.domain.GainSumsView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.PeriodHistory
import ch.brickinventoryapp.model.domain.PricePoint
import ch.brickinventoryapp.model.domain.ProfitView
import ch.brickinventoryapp.model.domain.SumsView
import ch.brickinventoryapp.model.domain.ValuationSetView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.ValueHistoryView
import ch.brickinventoryapp.model.util.parseInstant
import kotlinx.serialization.Serializable

/*
 * The store form of the finance tab's read models, version 1. Amounts lie as ten-thousandths
 * (Money), not as Double: these rows are new and need not match an older server model.
 */

@Serializable
internal data class ValuationRow(
    val currency: CurrencyCode = CurrencyCode.EUR,
    val condition: Condition = Condition.NEW,
    val cacheTtlHours: Int? = null,
    val foreignCurrencyPrices: Int = 0,
    val sets: List<ValuationSetRow> = emptyList(),
    val min: String = "0.00",
    val avg: String = "0.00",
    val max: String = "0.00",
)

@Serializable
internal data class ValuationSetRow(
    val setNumber: String,
    val addedAt: String? = null,
    val name: String? = null,
    val year: Int? = null,
    val quantity: Int = 1,
    val imageLocal: String? = null,
    val imageUrl: String? = null,
    val avgPrice: Long? = null,
    val qtyAvgPrice: Long? = null,
    val totalQtyAvg: String? = null,
    val totalAvg: String? = null,
    val valueTotal: Long? = null,
    val pnlPercent: Double? = null,
    val purchasePrice: Long? = null,
    val noPrice: Boolean = false,
    val acquisitions: List<ValuationPurchaseRow> = emptyList(),
    val mixed: Boolean = false,
    val error: String? = null,
)

@Serializable
internal data class PartsValuationRow(
    val currency: CurrencyCode = CurrencyCode.EUR,
    val parts: List<ManualPartRow> = emptyList(),
    val totalValue: String = "0.00",
    val foreignCurrencyPrices: Int = 0,
)

@Serializable
internal data class FiguresValuationRow(
    val currency: CurrencyCode = CurrencyCode.EUR,
    val figures: List<ManualMinifigRow> = emptyList(),
    val totalValue: String = "0.00",
    val foreignCurrencyPrices: Int = 0,
)

@Serializable
internal data class ProfitRow(
    val currency: CurrencyCode = CurrencyCode.EUR,
    val totals: GainSumsRow,
    val sets: List<GainRow> = emptyList(),
)

@Serializable
internal data class GainRow(
    val setNumber: String,
    val quantity: Int = 1,
    val currentPrice: Long? = null,
    val baselinePrice: Long? = null,
    val pnlPct: String? = null,
    val baselinePnlPct: String? = null,
    val pnlAmount: Long? = null,
    val pnlPercent: Double? = null,
    val baselinePnlPercent: Double? = null,
    val tilePrice: Long? = null,
    val tilePnlPct: Double? = null,
    val tileSource: String? = null,
)

@Serializable
internal data class GainSumsRow(
    val purchase: String,
    val current: String,
    val pnlPct: String? = null,
    val pnlPercent: Double? = null,
    val foreignCurrencyPrices: Int = 0,
    val grandTotal: String? = null,
    val positions: Int? = null,
    val positionsValued: Int? = null,
    val positionsWithoutMarketPrice: Int? = null,
    val positionsWithoutPurchasePrice: Int? = null,
    val basisCostBasis: String? = null,
    val basisMarketValue: String? = null,
    val basisPnlAmount: String? = null,
    val withoutMarketPriceCostBasis: String? = null,
    val withoutPurchasePriceMarketValue: String? = null,
)

/** One period of the collection value; the period is the row's key. */
@Serializable
internal data class ValueHistoryRow(
    val period: String,
    val currency: CurrencyCode,
    val changePercent: Double? = null,
    val points: List<PointRow> = emptyList(),
    val yAxis: List<PointRow> = emptyList(),
    val days: List<String> = emptyList(),
)

/** A chart point or an axis mark: label, amount, height 0..1. */
@Serializable
internal data class PointRow(val label: String, val value: Long, val fraction: Double)

internal object FinanceRows {
    private fun Money?.row() = this?.tenThousandths
    private fun Long?.money() = this?.let(::Money)

    fun valuation(v: ValuationView) = ValuationRow(v.currency, v.condition, v.cacheTtlHours, v.purchasePricesForeignCurrency,
        v.sets.map { s ->
            ValuationSetRow(s.setNumber, s.addedAt?.toString(), s.name, s.year, s.quantity, s.imageLocal, s.imageUrl,
                s.avgPrice.row(), s.qtyAvgPrice.row(), s.totalQtyAvg, s.totalAvg, s.valueTotal.row(), s.pnlPercent,
                s.purchasePrice.row(), s.noPrice, s.acquisitions.map(StoreRows::purchase), s.mixed, s.error)
        }, v.totals.min, v.totals.avg, v.totals.max)

    fun valuation(z: ValuationRow) = ValuationView(z.currency, z.condition, z.cacheTtlHours, z.foreignCurrencyPrices,
        z.sets.map { s ->
            ValuationSetView(s.setNumber, parseInstant(s.addedAt), s.name, s.year, s.quantity, s.imageLocal, s.imageUrl,
                s.avgPrice.money(), s.qtyAvgPrice.money(), s.totalQtyAvg, s.totalAvg, s.valueTotal.money(), s.pnlPercent,
                s.purchasePrice.money(), s.noPrice, s.acquisitions.map(StoreRows::purchase), s.mixed, s.error)
        }, SumsView(z.min, z.avg, z.max))

    fun partsValuation(v: PartsValuationView) =
        PartsValuationRow(v.currency, v.parts.map(StoreRows::manualPart), v.totalValue, v.purchasePricesForeignCurrency)

    fun partsValuation(z: PartsValuationRow) =
        PartsValuationView(z.currency, z.parts.map(StoreRows::manualPart), z.totalValue, z.foreignCurrencyPrices)

    fun figuresValuation(v: FiguresValuationView) =
        FiguresValuationRow(v.currency, v.figs.map(StoreRows::manualMinifig), v.totalValue, v.purchasePricesForeignCurrency)

    fun figuresValuation(z: FiguresValuationRow) =
        FiguresValuationView(z.currency, z.figures.map(StoreRows::manualMinifig), z.totalValue, z.foreignCurrencyPrices)

    fun profit(v: ProfitView) = ProfitRow(v.currency, v.totals.let { t ->
        GainSumsRow(t.purchase, t.current, t.pnlPct, t.pnlPercent, t.purchasePricesForeignCurrency, t.grandTotal, t.positions,
            t.positionsValued, t.positionsWithoutMarketPrice, t.positionsWithoutPurchasePrice, t.basisCostBasis,
            t.basisMarketValue, t.basisPnlAmount, t.withoutMarketPriceCostBasis, t.withoutPurchasePriceMarketValue)
    }, v.sets.map { g ->
        GainRow(g.setNumber, g.quantity, g.currentPrice.row(), g.baselinePrice.row(), g.pnlPct, g.baselinePnlPct,
            g.pnlAmount.row(), g.pnlPercent, g.baselinePnlPercent, g.tilePrice.row(), g.tilePnlPct, g.tileSource)
    })

    fun profit(z: ProfitRow) = ProfitView(z.currency, z.totals.let { t ->
        GainSumsView(t.purchase, t.current, t.pnlPct, t.pnlPercent, t.foreignCurrencyPrices, t.grandTotal, t.positions,
            t.positionsValued, t.positionsWithoutMarketPrice, t.positionsWithoutPurchasePrice, t.basisCostBasis,
            t.basisMarketValue, t.basisPnlAmount, t.withoutMarketPriceCostBasis, t.withoutPurchasePriceMarketValue)
    }, z.sets.map { g ->
        GainRowView(g.setNumber, g.quantity, g.currentPrice.money(), g.baselinePrice.money(), g.pnlPct, g.baselinePnlPct,
            g.pnlAmount.money(), g.pnlPercent, g.baselinePnlPercent, g.tilePrice.money(), g.tilePnlPct, g.tileSource)
    })

    fun history(p: PeriodHistory) = p.history.let { h ->
        ValueHistoryRow(p.period, h.currency, h.changePercent, h.points.map { PointRow(it.xLabel, it.value.tenThousandths, it.yFrac) },
            h.yAxis.map { PointRow(it.label, it.value.tenThousandths, it.frac) }, h.days)
    }

    fun history(z: ValueHistoryRow) = PeriodHistory(z.period, ValueHistoryView(z.currency, z.changePercent,
        z.points.map { PricePoint(it.label, Money(it.value), it.fraction) },
        z.yAxis.map { ChartAxis(it.label, Money(it.value), it.fraction) }, z.days))
}
