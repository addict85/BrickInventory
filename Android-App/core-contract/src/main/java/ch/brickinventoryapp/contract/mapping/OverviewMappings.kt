package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.FinanceOverviewResponse
import ch.brickinventoryapp.contract.OverviewChart
import ch.brickinventoryapp.contract.OverviewSection
import ch.brickinventoryapp.model.domain.ChartChangeView
import ch.brickinventoryapp.model.domain.ChartPointView
import ch.brickinventoryapp.model.domain.DayChangeView
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.OverviewCardsView
import ch.brickinventoryapp.model.domain.OverviewChartView
import ch.brickinventoryapp.model.domain.OverviewExcludedView
import ch.brickinventoryapp.model.domain.OverviewPositionsView
import ch.brickinventoryapp.model.domain.OverviewSectionsView
import ch.brickinventoryapp.model.domain.PriceRangeView
import ch.brickinventoryapp.model.domain.PriceService
import ch.brickinventoryapp.model.domain.SectionSumView
import ch.brickinventoryapp.model.domain.TimeTickView
import ch.brickinventoryapp.model.domain.ValueTickView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.domain.asMoneyRequired
import ch.brickinventoryapp.model.util.parseInstant

// The finance overview: cards, sections and chart as the server computed them.
// A day the app cannot read drops the point instead of placing it at an invented time.

public fun FinanceOverviewResponse.asView(): FinanceOverviewView = FinanceOverviewView(
    asOf = parseInstant(asOf),
    currency = currency,
    pricesOldestAt = parseInstant(pricesOldestAt),
    cards = cards.let {
        OverviewCardsView(
            it.costBasis.asMoney(),
            it.marketValue.asMoneyRequired(),
            it.pnlAmount.asMoney(),
            it.pnlPercent,
            it.totalPaid.asMoneyRequired(),
            it.totalMarketValue.asMoneyRequired(),
            it.costPartial,
            it.valuePartial
        )
    },
    positions = positions.let {
        OverviewPositionsView(
            it.total,
            it.valued,
            it.withoutMarketPrice,
            it.withoutPurchasePrice,
            it.estimatedPurchasePrices,
            it.foreignCurrencyPurchases
        )
    },
    excluded = OverviewExcludedView(
        excluded.withoutMarketPriceCost.asMoneyRequired(),
        excluded.withoutPurchasePriceValue.asMoneyRequired()
    ),
    sections = OverviewSectionsView(sections.sets.asView(), sections.parts.asView(), sections.figs.asView()),
    priceRange = priceRange?.let { PriceRangeView(it.min.asMoneyRequired(), it.avg.asMoneyRequired(), it.max.asMoneyRequired()) },
    chart = chart.asView(),
    dayChange = dayChange?.let { DayChangeView(it.amount.asMoneyRequired(), it.percent) },
    priceService = PriceService.from(priceService),
    olderPriceService = PriceService.older(olderPriceService),
)

public fun OverviewSection.asView(): SectionSumView = SectionSumView(purchase.asMoneyRequired(), value.asMoneyRequired())

public fun OverviewChart.asView(): OverviewChartView = OverviewChartView(
    period = period,
    monthly = resolution == "month",
    enoughHistory = enoughHistory,
    points = points.mapNotNull { p -> parseInstant(p.date)?.let { ChartPointView(it, p.value.asMoneyRequired(), p.xFrac, p.yFrac) } },
    xTicks = xTicks.mapNotNull { t -> parseInstant(t.date)?.let { TimeTickView(it, t.xFrac, t.labelKind == "month") } },
    yTicks = yTicks.map { ValueTickView(it.value.asMoneyRequired(), it.frac) },
    referenceLine = referenceLine?.let { ValueTickView(it.value.asMoneyRequired(), it.frac) },
    change = change?.let { c ->
        parseInstant(c.since)?.let { ChartChangeView(c.percent, it, c.from.asMoneyRequired(), c.to.asMoneyRequired()) }
    },
)
