package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.ChartChangeView
import ch.brickinventoryapp.model.domain.ChartPointView
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.OverviewCardsView
import ch.brickinventoryapp.model.domain.OverviewChartView
import ch.brickinventoryapp.model.domain.OverviewExcludedView
import ch.brickinventoryapp.model.domain.OverviewPositionsView
import ch.brickinventoryapp.model.domain.OverviewSectionsView
import ch.brickinventoryapp.model.domain.PeriodOverview
import ch.brickinventoryapp.model.domain.PriceRangeView
import ch.brickinventoryapp.model.domain.PriceService
import ch.brickinventoryapp.model.domain.SectionSumView
import ch.brickinventoryapp.model.domain.TimeTickView
import ch.brickinventoryapp.model.domain.ValueTickView
import ch.brickinventoryapp.model.util.parseInstant
import kotlinx.serialization.Serializable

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
    /** Empty in a row from before the choice of a service: BrickLink. */
    val priceService: String = "",
    /** Empty while the history knows one service only, and in a row from before the app knew this. */
    val olderPriceService: String = "",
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

internal object OverviewRows {

    fun overview(p: PeriodOverview) = p.overview.let { o ->
        val c = o.cards
        val q = o.positions
        val sec = o.sections
        OverviewRow(
            p.period, o.asOf?.toString(), o.currency, o.pricesOldestAt?.toString(),
            CardsRow(
                c.costBasis.row(),
                c.marketValue.tenThousandths,
                c.pnlAmount.row(),
                c.pnlPercent,
                c.totalPaid.tenThousandths,
                c.totalMarketValue.tenThousandths,
                c.costPartial,
                c.valuePartial
            ),
            listOf(q.total, q.valued, q.withoutMarketPrice, q.withoutPurchasePrice, q.estimatedPurchasePrices, q.foreignCurrencyPurchases),
            listOf(o.excluded.withoutMarketPriceCost.tenThousandths, o.excluded.withoutPurchasePriceValue.tenThousandths),
            listOf(sec.sets, sec.parts, sec.figs).flatMap { listOf(it.purchase.tenThousandths, it.value.tenThousandths) },
            o.priceRange?.let { listOf(it.min.tenThousandths, it.avg.tenThousandths, it.max.tenThousandths) },
            chart(o.chart),
            // One this app does not know stays unnamed after a restart too.
            o.priceService?.identifier ?: "?",
            o.olderPriceService?.identifier.orEmpty()
        )
    }

    private fun chart(c: OverviewChartView) = ChartRow(
        c.period,
        c.monthly,
        c.enoughHistory,
        c.points.map { ChartPointRow(it.date.toString(), it.value.tenThousandths, it.xFrac, it.yFrac) },
        c.xTicks.map { TickRow(date = it.date.toString(), frac = it.xFrac, monthly = it.monthly) },
        c.yTicks.map { TickRow(value = it.value.tenThousandths, frac = it.frac) },
        c.referenceLine?.let { TickRow(value = it.value.tenThousandths, frac = it.frac) },
        c.change?.let { ChangeRow(it.percent, it.since.toString(), it.from.tenThousandths, it.to.tenThousandths) }
    )

    fun overview(row: OverviewRow): PeriodOverview {
        val c = row.cards
        val q = row.positions
        val s = row.sections.map(::Money)
        return PeriodOverview(
            row.period,
            FinanceOverviewView(
                parseInstant(row.asOf), row.currency, parseInstant(row.pricesOldestAt),
                OverviewCardsView(
                    c.costBasis.money(),
                    Money(c.marketValue),
                    c.pnlAmount.money(),
                    c.pnlPercent,
                    Money(c.totalPaid),
                    Money(c.totalMarketValue),
                    c.costPartial,
                    c.valuePartial
                ),
                OverviewPositionsView(q[0], q[1], q[2], q[3], q[4], q[5]),
                OverviewExcludedView(Money(row.excluded[0]), Money(row.excluded[1])),
                OverviewSectionsView(SectionSumView(s[0], s[1]), SectionSumView(s[2], s[3]), SectionSumView(s[4], s[5])),
                row.priceRange?.let { PriceRangeView(Money(it[0]), Money(it[1]), Money(it[2])) },
                chart(row.chart),
                priceService = PriceService.from(row.priceService),
                olderPriceService = PriceService.older(row.olderPriceService)
            )
        )
    }

    private fun chart(c: ChartRow) = OverviewChartView(
        c.period,
        c.monthly,
        c.enoughHistory,
        c.points.mapNotNull { p -> parseInstant(p.date)?.let { ChartPointView(it, Money(p.value), p.xFrac, p.yFrac) } },
        c.xTicks.mapNotNull { t -> parseInstant(t.date)?.let { TimeTickView(it, t.frac, t.monthly) } },
        c.yTicks.map { ValueTickView(Money(it.value), it.frac) },
        c.referenceLine?.let { ValueTickView(Money(it.value), it.frac) },
        c.change?.let { g -> parseInstant(g.since)?.let { ChartChangeView(g.percent, it, Money(g.from), Money(g.to)) } }
    )
}
