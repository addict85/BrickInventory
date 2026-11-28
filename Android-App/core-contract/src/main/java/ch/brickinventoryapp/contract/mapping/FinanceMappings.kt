package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.DashboardStats
import ch.brickinventoryapp.contract.FigsValuationResponse
import ch.brickinventoryapp.contract.PartsValuationResponse
import ch.brickinventoryapp.contract.PnlResponse
import ch.brickinventoryapp.contract.PnlSetRow
import ch.brickinventoryapp.contract.PnlTotals
import ch.brickinventoryapp.contract.FinanceOverviewResponse
import ch.brickinventoryapp.contract.OverviewChart
import ch.brickinventoryapp.contract.OverviewSection
import ch.brickinventoryapp.contract.Totals
import ch.brickinventoryapp.contract.ValuationResponse
import ch.brickinventoryapp.contract.ValuationSet
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.GainRowView
import ch.brickinventoryapp.model.domain.GainSumsView
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.ProfitView
import ch.brickinventoryapp.model.domain.SumsView
import ch.brickinventoryapp.model.domain.ValuationSetView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.ChartChangeView
import ch.brickinventoryapp.model.domain.ChartPointView
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.OverviewCardsView
import ch.brickinventoryapp.model.domain.OverviewChartView
import ch.brickinventoryapp.model.domain.OverviewExcludedView
import ch.brickinventoryapp.model.domain.OverviewPositionsView
import ch.brickinventoryapp.model.domain.OverviewSectionsView
import ch.brickinventoryapp.model.domain.PriceRangeView
import ch.brickinventoryapp.model.domain.SectionSumView
import ch.brickinventoryapp.model.domain.TimeTickView
import ch.brickinventoryapp.model.domain.ValueTickView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.domain.asMoneyRequired
import ch.brickinventoryapp.model.util.parseInstant

/** total_parts is already the sum here; set_parts is missing on older servers, then from the difference. */
fun DashboardStats.asView() = MetricsView(
    totalSets = totalSets,
    totalQuantity = totalQuantity,
    totalInstructions = totalInstructions,
    totalParts = totalParts,
    totalMinifigs = totalMinifigs,
    partsFromSets = setParts ?: manualParts?.let { totalParts - it },
    partsSingle = manualParts,
)

fun PartsValuationResponse.asView() = PartsValuationView(
    currency = currency,
    parts = parts.map { it.asView() },
    totalValue = totalValue,
    purchasePricesForeignCurrency = foreignCurrencyPurchases,
)

fun FigsValuationResponse.asView() = FiguresValuationView(
    currency = currency,
    figs = figs.map { it.asView() },
    totalValue = totalValue,
    purchasePricesForeignCurrency = foreignCurrencyPurchases,
)

fun PnlResponse.asView() = ProfitView(
    currency = currency,
    totals = totals.asView(),
    sets = sets.map { it.asView() },
)

fun PnlSetRow.asView() = GainRowView(
    setNumber = setNumber,
    quantity = quantity,
    currentPrice = currentPrice.asMoney(),
    baselinePrice = baselinePrice.asMoney(),
    pnlPct = pnlPct,
    baselinePnlPct = baselinePnlPct,
    pnlAmount = pnlAmount.asMoney(),
    pnlPercent = pnlPercent,
    baselinePnlPercent = baselinePnlPercent,
    tilePrice = tilePrice.asMoney(),
    tilePnlPct = tilePnlPct,
    tileSource = tileSource,
)

fun PnlTotals.asView() = GainSumsView(
    purchase = purchase,
    current = current,
    pnlPct = pnlPct,
    pnlPercent = pnlPercent,
    purchasePricesForeignCurrency = foreignCurrencyPurchases,
    grandTotal = grandTotal,
    positions = positions,
    positionsValued = positionsValued,
    positionsWithoutMarketPrice = positionsWithoutMarketPrice,
    positionsWithoutPurchasePrice = positionsWithoutPurchasePrice,
    basisCostBasis = baselineCost,
    basisMarketValue = baselineMarketValue,
    basisPnlAmount = baselinePnlAmount,
    withoutMarketPriceCostBasis = costWithoutMarketPrice,
    withoutPurchasePriceMarketValue = marketValueWithoutPurchasePrice,
)

fun ValuationResponse.asView() = ValuationView(
    currency = currency,
    condition = condition,
    cacheTtlHours = cacheTtlHours,
    purchasePricesForeignCurrency = foreignCurrencyPurchases,
    sets = sets.map { it.asView() },
    totals = totals.asView(),
)

fun ValuationSet.asView() = ValuationSetView(
    setNumber = setNumber,
    addedAt = parseInstant(addedAt),
    name = name,
    year = year,
    quantity = quantity,
    imageLocal = imageLocal,
    imageUrl = imageUrl,
    avgPrice = avgPrice.asMoney(),
    qtyAvgPrice = qtyAvgPrice.asMoney(),
    totalQtyAvg = totalQtyAvg,
    totalAvg = totalAvg,
    valueTotal = valueTotal.asMoney(),
    pnlPercent = pnlPercent,
    purchasePrice = purchasePrice.asMoney(),
    noPrice = noPrice,
    acquisitions = acquisitions.map { it.asView() },
    mixed = mixed,
    error = error,
)

fun Totals.asView() = SumsView(
    min = min,
    avg = avg,
    max = max,
)

fun FinanceOverviewResponse.asView() = FinanceOverviewView(
    asOf = parseInstant(asOf),
    currency = currency,
    pricesOldestAt = parseInstant(pricesOldestAt),
    cards = cards.let {
        OverviewCardsView(it.costBasis.asMoney(), it.marketValue.asMoneyRequired(), it.pnlAmount.asMoney(), it.pnlPercent,
            it.totalPaid.asMoneyRequired(), it.totalMarketValue.asMoneyRequired(), it.costPartial, it.valuePartial)
    },
    positions = positions.let {
        OverviewPositionsView(it.total, it.valued, it.withoutMarketPrice, it.withoutPurchasePrice,
            it.estimatedPurchasePrices, it.foreignCurrencyPurchases)
    },
    excluded = OverviewExcludedView(excluded.withoutMarketPriceCost.asMoneyRequired(),
        excluded.withoutPurchasePriceValue.asMoneyRequired()),
    sections = OverviewSectionsView(sections.sets.asView(), sections.parts.asView(), sections.figs.asView()),
    priceRange = priceRange?.let { PriceRangeView(it.min.asMoneyRequired(), it.avg.asMoneyRequired(), it.max.asMoneyRequired()) },
    chart = chart.asView(),
)

fun OverviewSection.asView() = SectionSumView(purchase.asMoneyRequired(), value.asMoneyRequired())

fun OverviewChart.asView() = OverviewChartView(
    period = period,
    monthly = resolution == "month",
    enoughHistory = enoughHistory,
    points = points.map { ChartPointView(it.date, it.value.asMoneyRequired(), it.xFrac, it.yFrac) },
    xTicks = xTicks.map { TimeTickView(it.date, it.xFrac, it.labelKind == "month") },
    yTicks = yTicks.map { ValueTickView(it.value.asMoneyRequired(), it.frac) },
    referenceLine = referenceLine?.let { ValueTickView(it.value.asMoneyRequired(), it.frac) },
    change = change?.let { ChartChangeView(it.percent, it.since, it.from.asMoneyRequired(), it.to.asMoneyRequired()) },
)
