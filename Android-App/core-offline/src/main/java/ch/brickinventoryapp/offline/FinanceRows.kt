package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.ChartChangeView
import ch.brickinventoryapp.model.domain.ChartPointView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.GainRowView
import ch.brickinventoryapp.model.domain.GainSumsView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.OverviewCardsView
import ch.brickinventoryapp.model.domain.OverviewChartView
import ch.brickinventoryapp.model.domain.OverviewExcludedView
import ch.brickinventoryapp.model.domain.OverviewPositionsView
import ch.brickinventoryapp.model.domain.OverviewSectionsView
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.PeriodOverview
import ch.brickinventoryapp.model.domain.PriceRangeView
import ch.brickinventoryapp.model.domain.ProfitView
import ch.brickinventoryapp.model.domain.SectionSumView
import ch.brickinventoryapp.model.domain.SumsView
import ch.brickinventoryapp.model.domain.TimeTickView
import ch.brickinventoryapp.model.domain.ValuationSetView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.ValueTickView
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

/**
 * The finance overview of one period, version 2 of the VALUE_HISTORY slot: version 1 held the
 * older chart without cards and cannot become an overview, such a row is discarded and fetched anew.
 * [asOf] is the server's time of the snapshot; the screen names it when it shows the stored row.
 */
@Serializable
internal data class OverviewRow(
    val period: String,
    val asOf: String? = null,
    val currency: CurrencyCode,
    val pricesOldestAt: String? = null,
    val cards: CardsRow,
    val positions: List<Int>,
    val excluded: List<Long>,
    val sections: List<Long>,
    val priceRange: List<Long>? = null,
    val chart: ChartRow,
)

@Serializable
internal data class CardsRow(
    val costBasis: Long? = null,
    val marketValue: Long,
    val pnlAmount: Long? = null,
    val pnlPercent: Double? = null,
    val totalPaid: Long,
    val totalMarketValue: Long,
    val costPartial: Boolean = false,
    val valuePartial: Boolean = false,
)

@Serializable
internal data class ChartRow(
    val period: String,
    val monthly: Boolean,
    val enoughHistory: Boolean,
    val points: List<ChartPointRow> = emptyList(),
    val xTicks: List<TickRow> = emptyList(),
    val yTicks: List<TickRow> = emptyList(),
    val referenceLine: TickRow? = null,
    val change: ChangeRow? = null,
)

@Serializable
internal data class ChartPointRow(val date: String, val value: Long, val xFrac: Double, val yFrac: Double)

/** A tick: [date] on the time axis, [value] on the value axis; [monthly] only for the time axis. */
@Serializable
internal data class TickRow(val date: String? = null, val value: Long = 0, val frac: Double, val monthly: Boolean = false)

@Serializable
internal data class ChangeRow(val percent: Double, val since: String, val from: Long, val to: Long)

private fun Money?.row() = this?.tenThousandths

private fun Long?.money() = this?.let(::Money)

internal object FinanceRows {

    fun valuation(v: ValuationView) = ValuationRow(v.currency, v.condition, v.cacheTtlHours, v.purchasePricesForeignCurrency,
        v.sets.map { s ->
            ValuationSetRow(s.setNumber, s.addedAt?.toString(), s.name, s.year, s.quantity, s.imageLocal, s.imageUrl,
                s.avgPrice.row(), s.qtyAvgPrice.row(), s.totalQtyAvg, s.totalAvg, s.valueTotal.row(), s.pnlPercent,
                s.purchasePrice.row(), s.noPrice, s.acquisitions.map(ManualRows::purchase), s.mixed, s.error)
        }, v.totals.min, v.totals.avg, v.totals.max)

    fun valuation(z: ValuationRow) = ValuationView(z.currency, z.condition, z.cacheTtlHours, z.foreignCurrencyPrices,
        z.sets.map { s ->
            ValuationSetView(s.setNumber, parseInstant(s.addedAt), s.name, s.year, s.quantity, s.imageLocal, s.imageUrl,
                s.avgPrice.money(), s.qtyAvgPrice.money(), s.totalQtyAvg, s.totalAvg, s.valueTotal.money(), s.pnlPercent,
                s.purchasePrice.money(), s.noPrice, s.acquisitions.map(ManualRows::purchase), s.mixed, s.error)
        }, SumsView(z.min, z.avg, z.max))

    fun partsValuation(v: PartsValuationView) =
        PartsValuationRow(v.currency, v.parts.map(ManualRows::manualPart), v.totalValue, v.purchasePricesForeignCurrency)

    fun partsValuation(z: PartsValuationRow) =
        PartsValuationView(z.currency, z.parts.map(ManualRows::manualPart), z.totalValue, z.foreignCurrencyPrices)

    fun figuresValuation(v: FiguresValuationView) =
        FiguresValuationRow(v.currency, v.figs.map(ManualRows::manualMinifig), v.totalValue, v.purchasePricesForeignCurrency)

    fun figuresValuation(z: FiguresValuationRow) =
        FiguresValuationView(z.currency, z.figures.map(ManualRows::manualMinifig), z.totalValue, z.foreignCurrencyPrices)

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

    fun overview(p: PeriodOverview) = p.overview.let { o ->
        val c = o.cards
        val q = o.positions
        val sec = o.sections
        OverviewRow(p.period, o.asOf?.toString(), o.currency, o.pricesOldestAt?.toString(),
            CardsRow(c.costBasis.row(), c.marketValue.tenThousandths, c.pnlAmount.row(), c.pnlPercent,
                c.totalPaid.tenThousandths, c.totalMarketValue.tenThousandths, c.costPartial, c.valuePartial),
            listOf(q.total, q.valued, q.withoutMarketPrice, q.withoutPurchasePrice, q.estimatedPurchasePrices, q.foreignCurrencyPurchases),
            listOf(o.excluded.withoutMarketPriceCost.tenThousandths, o.excluded.withoutPurchasePriceValue.tenThousandths),
            listOf(sec.sets, sec.parts, sec.figs).flatMap { listOf(it.purchase.tenThousandths, it.value.tenThousandths) },
            o.priceRange?.let { listOf(it.min.tenThousandths, it.avg.tenThousandths, it.max.tenThousandths) },
            chart(o.chart))
    }

    private fun chart(c: OverviewChartView) = ChartRow(c.period, c.monthly, c.enoughHistory,
        c.points.map { ChartPointRow(it.date, it.value.tenThousandths, it.xFrac, it.yFrac) },
        c.xTicks.map { TickRow(date = it.date, frac = it.xFrac, monthly = it.monthly) },
        c.yTicks.map { TickRow(value = it.value.tenThousandths, frac = it.frac) },
        c.referenceLine?.let { TickRow(value = it.value.tenThousandths, frac = it.frac) },
        c.change?.let { ChangeRow(it.percent, it.since, it.from.tenThousandths, it.to.tenThousandths) })

    fun overview(z: OverviewRow): PeriodOverview {
        val c = z.cards
        val q = z.positions
        val s = z.sections.map(::Money)
        return PeriodOverview(z.period, FinanceOverviewView(
            parseInstant(z.asOf), z.currency, parseInstant(z.pricesOldestAt),
            OverviewCardsView(c.costBasis.money(), Money(c.marketValue), c.pnlAmount.money(), c.pnlPercent,
                Money(c.totalPaid), Money(c.totalMarketValue), c.costPartial, c.valuePartial),
            OverviewPositionsView(q[0], q[1], q[2], q[3], q[4], q[5]),
            OverviewExcludedView(Money(z.excluded[0]), Money(z.excluded[1])),
            OverviewSectionsView(SectionSumView(s[0], s[1]), SectionSumView(s[2], s[3]), SectionSumView(s[4], s[5])),
            z.priceRange?.let { PriceRangeView(Money(it[0]), Money(it[1]), Money(it[2])) },
            chart(z.chart)))
    }

    private fun chart(c: ChartRow) = OverviewChartView(c.period, c.monthly, c.enoughHistory,
        c.points.map { ChartPointView(it.date, Money(it.value), it.xFrac, it.yFrac) },
        c.xTicks.map { TimeTickView(it.date.orEmpty(), it.frac, it.monthly) },
        c.yTicks.map { ValueTickView(Money(it.value), it.frac) },
        c.referenceLine?.let { ValueTickView(Money(it.value), it.frac) },
        c.change?.let { ChartChangeView(it.percent, it.since, Money(it.from), Money(it.to)) })
}
