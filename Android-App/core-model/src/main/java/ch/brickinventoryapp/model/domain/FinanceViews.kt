package ch.brickinventoryapp.model.domain

import java.time.Instant

// Valuation, profit and key figures; amounts come ready from the server.

public data class MetricsView(
    val totalSets: Int,
    val totalQuantity: Int,
    val totalInstructions: Int,
    val totalParts: Int,
    val totalMinifigs: Int,
    val partsFromSets: Int? = null,
    val partsSingle: Int? = null,
)

public data class PartsValuationView(
    val currency: CurrencyCode = CurrencyCode.DEFAULT,
    val parts: List<ManualPartView> = emptyList(),
    val valueTotal: Money?,
    val foreignCurrencyPurchases: Int = 0,
)

public data class FiguresValuationView(
    val currency: CurrencyCode = CurrencyCode.DEFAULT,
    val figs: List<ManualMinifigView> = emptyList(),
    val valueTotal: Money?,
    val foreignCurrencyPurchases: Int = 0,
)

public data class ProfitView(
    val currency: CurrencyCode = CurrencyCode.DEFAULT,
    val totals: GainSumsView,
    val sets: List<GainRowView> = emptyList(),
)

public data class GainRowView(
    val setNumber: String,
    val quantity: Int = 1,
    val currentPrice: Money? = null,
    val baselinePrice: Money? = null,
    val pnlAmount: Money? = null,
    val pnlPercent: Double? = null,
    val baselinePnlPercent: Double? = null,
    val tilePrice: Money? = null,
    val tilePnlPct: Double? = null,
    val tileSource: String? = null,
)

public data class GainSumsView(
    val purchase: String,
    val current: String,
    val pnlPercent: Double? = null,
    val foreignCurrencyPurchases: Int = 0,
    val grandTotal: String? = null,
    val positions: Int? = null,
    val positionsValued: Int? = null,
    val positionsWithoutMarketPrice: Int? = null,
    val positionsWithoutPurchasePrice: Int? = null,
    val baselineCost: String? = null,
    val baselineMarketValue: String? = null,
    val baselinePnlAmount: String? = null,
    val costWithoutMarketPrice: String? = null,
    val marketValueWithoutPurchasePrice: String? = null,
)

public data class ValuationView(
    val currency: CurrencyCode = CurrencyCode.DEFAULT,
    val condition: Condition = Condition.NEW,
    val cacheTtlHours: Int? = null,
    val foreignCurrencyPurchases: Int = 0,
    val sets: List<ValuationSetView> = emptyList(),
    val totals: SumsView = SumsView(),
)

public data class ValuationSetView(
    val setNumber: String,
    val addedAt: Instant? = null,
    val name: String? = null,
    val year: Int? = null,
    val quantity: Int = 1,
    val imageLocal: String? = null,
    val imageUrl: String? = null,
    val avgPrice: Money? = null,
    val qtyAvgPrice: Money? = null,
    val totalQtyAvg: String? = null,
    val totalAvg: String? = null,
    val valueTotal: Money? = null,
    val pnlPercent: Double? = null,
    val purchasePrice: Money? = null,
    val noPrice: Boolean = false,
    val acquisitions: List<ValuationPurchaseView> = emptyList(),
    val mixed: Boolean = false,
    /** Why there is no price for this set; null if there is one. */
    val error: String? = null,
    /** Purchase price of all copies of the row, from the server: the app does not multiply money. */
    val purchaseTotal: Money? = null,
)

public data class SumsView(
    val min: String = "0.00",
    val avg: String = "0.00",
    val max: String = "0.00",
)

/**
 * The finance page as the server computed it for one period: cards, counts, price range and
 * chart from one snapshot. The app shows these numbers as they come and only formats them.
 */
public data class FinanceOverviewView(
    val asOf: Instant?,
    val currency: CurrencyCode,
    val pricesOldestAt: Instant?,
    val cards: OverviewCardsView,
    val positions: OverviewPositionsView,
    val excluded: OverviewExcludedView,
    val sections: OverviewSectionsView,
    val priceRange: PriceRangeView?,
    val chart: OverviewChartView,
    /** Null offline and without a recorded day before today. */
    val dayChange: DayChangeView? = null,
    val priceService: PriceService? = PriceService.BRICKLINK,
    /** The other service, while the history still shows its prices from before a switch. */
    val olderPriceService: PriceService? = null,
)

/** Today's market value against the last recorded day before it, as the server computed it. */
public data class DayChangeView(val amount: Money, val percent: Double?)

/** [costBasis] and [pnlAmount] are null when no position has both a purchase and a market price. */
public data class OverviewCardsView(
    val costBasis: Money?,
    val marketValue: Money,
    val pnlAmount: Money?,
    val pnlPercent: Double?,
    val totalPaid: Money,
    val totalMarketValue: Money,
    val costPartial: Boolean,
    val valuePartial: Boolean,
)

public data class OverviewPositionsView(
    val total: Int,
    val valued: Int,
    val withoutMarketPrice: Int,
    val withoutPurchasePrice: Int,
    val estimatedPurchasePrices: Int,
    val foreignCurrencyPurchases: Int,
)

public data class OverviewExcludedView(val withoutMarketPriceCost: Money, val withoutPurchasePriceValue: Money)

public data class SectionSumView(val purchase: Money, val value: Money)

public data class OverviewSectionsView(val sets: SectionSumView, val parts: SectionSumView, val figs: SectionSumView)

/** Over the same positions as the cards: [avg] is the market value. */
public data class PriceRangeView(val min: Money, val avg: Money, val max: Money)

/** Positions in fractions of the drawing area, 0 left/bottom and 1 right/top; days as ISO text. */
public data class OverviewChartView(
    val period: String,
    val monthly: Boolean,
    val enoughHistory: Boolean,
    val points: List<ChartPointView>,
    val xTicks: List<TimeTickView>,
    val yTicks: List<ValueTickView>,
    val referenceLine: ValueTickView?,
    val change: ChartChangeView?,
)

public data class ChartPointView(val date: Instant, val value: Money, val xFrac: Double, val yFrac: Double)

/** [monthly]: labelled with month and year, otherwise with the day. */
public data class TimeTickView(val date: Instant, val xFrac: Double, val monthly: Boolean)

public data class ValueTickView(val value: Money, val frac: Double)

public data class ChartChangeView(val percent: Double, val since: Instant, val from: Money, val to: Money)

/** An overview together with the period it was asked for, as the store keeps it: one row per period. */
public data class PeriodOverview(val period: String, val overview: FinanceOverviewView)
