package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.GuestAcquisition
import ch.brickinventoryapp.contract.GuestPriceHistoryResponse
import ch.brickinventoryapp.contract.GuestSet
import ch.brickinventoryapp.contract.GuestStatsResponseStats
import ch.brickinventoryapp.contract.GuestWanted
import ch.brickinventoryapp.contract.GuestWantedDetailResponse
import ch.brickinventoryapp.contract.PriceChartData
import ch.brickinventoryapp.contract.PriceHistoryPoint
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.PriceHistoryView
import ch.brickinventoryapp.model.domain.PricePerStateView
import ch.brickinventoryapp.model.domain.PriceService
import ch.brickinventoryapp.model.domain.PurchaseView
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.domain.StateValuationView
import ch.brickinventoryapp.model.domain.TilePrice
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.util.parseInstant

// The guest routes answer in the owner's field names (Web-App docs/sharing.md), so a guest's rows become the very
// views the owner's screens draw. What a share hides (purchase prices) arrives as null and stays null here; an
// older server leaves the newer fields out, and their defaults fall back to the older ones (`image`, `market_price`). This file: the sets, their history and purchases, and the wishlist.

public fun GuestSet.asView(): SetView = SetView(
    setNumber = setNumber,
    name = name,
    year = year,
    theme = theme,
    pieces = pieces,
    minifigs = minifigs,
    quantity = quantity,
    imageUrl = foreign(imageUrl, image),
    imageLocal = local(imageLocal, image),
    addedAt = parseInstant(addedAt),
    condition = Condition.from(condition),
    conditions = conditions(this.conditions),
    maxPurchasePrice = maxPurchasePrice.asMoney(),
    avgPurchasePrice = avgPurchasePrice.asMoney(),
    usedCount = usedCount,
    instructions = instructions.map { it.asView() },
)

/** The tile's amount and P&L; an older server sends only market price and P&L, which is the same tile. */
public fun GuestSet.asTilePrice(): TilePrice =
    if (tilePrice != null || tileSource != null) {
        TilePrice(tilePrice.asMoney(), tilePnlPct, tileSource)
    } else {
        TilePrice(marketPrice.asMoney(), pnlPercent, "market")
    }

public fun GuestStatsResponseStats.asView(): MetricsView = MetricsView(
    totalSets = totalSets,
    totalQuantity = totalQuantity,
    totalInstructions = totalInstructions,
    totalParts = totalParts,
    totalMinifigs = totalMinifigs,
    partsFromSets = setParts,
    partsSingle = manualParts,
)

private fun historyPoints(points: List<PriceHistoryPoint>) = points.map { it.asView() }

private fun state(market: Double?, purchase: Double?, pnl: Double?) =
    StateValuationView(market.asMoney(), purchase.asMoney(), pnl)

private fun history(
    currency: String,
    historyNew: List<PriceHistoryPoint>,
    historyUsed: List<PriceHistoryPoint>,
    byCondition: PricePerStateView,
    chart: PriceChartData,
    priceService: String,
    olderPriceService: String,
) = PriceHistoryView(
    currency = CurrencyCode(currency),
    historyNew = historyPoints(historyNew),
    historyUsed = historyPoints(historyUsed),
    byCondition = byCondition,
    chart = chart.asView(),
    // The detail's P&L and purchase line read the first condition held, as the owner's history does.
    pnlPercent = (byCondition.new ?: byCondition.used)?.pnlPct,
    purchasePrice = (byCondition.new ?: byCondition.used)?.purchasePrice,
    priceService = PriceService.from(priceService),
    olderPriceService = PriceService.older(olderPriceService),
)

public fun GuestPriceHistoryResponse.asView(): PriceHistoryView = history(
    currency,
    historyNew,
    historyUsed,
    PricePerStateView(
        byCondition.n?.let { state(it.marketPrice, it.purchasePrice, it.pnlPercent) },
        byCondition.u?.let { state(it.marketPrice, it.purchasePrice, it.pnlPercent) },
    ),
    chart,
    priceService,
    olderPriceService,
)

public fun GuestAcquisition.asView(index: Int): PurchaseView = PurchaseView(
    // A guest never edits a purchase; the position only keeps the rows apart.
    id = index,
    quantity = quantity,
    purchasePrice = purchasePrice.asMoney(),
    condition = Condition.from(condition) ?: Condition.NEW,
    createdAt = parseInstant(createdAt),
    priceEstimated = priceEstimated,
    currency = currency?.let { CurrencyCode(it) },
)

public fun GuestWanted.asView(fallbackCurrency: String): WantedItemView = WantedItemView(
    setNumber = setNumber,
    condition = Condition.from(condition) ?: Condition.NEW,
    createdAt = parseInstant(createdAt),
    name = name,
    year = year,
    numParts = numParts ?: pieces,
    imageUrl = foreign(imageUrl, image),
    imageLocal = local(imageLocal, image),
    marketPrice = marketPrice.asMoney(),
    currency = CurrencyCode(currency.ifBlank { fallbackCurrency }),
    owned = owned,
    priceComparisonUrl = priceComparisonUrl,
)

/** The price history of a wanted set, in the shape of a held set's. */
public fun GuestWantedDetailResponse.historyView(): PriceHistoryView = history(
    currency,
    historyNew,
    historyUsed,
    PricePerStateView(
        byCondition.n?.let { state(it.marketPrice, it.purchasePrice, it.pnlPercent) },
        byCondition.u?.let { state(it.marketPrice, it.purchasePrice, it.pnlPercent) },
    ),
    chart,
    priceService,
    olderPriceService,
)
