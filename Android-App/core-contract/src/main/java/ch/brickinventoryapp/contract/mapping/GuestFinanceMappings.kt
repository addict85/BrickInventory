package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.GuestFinanceOverviewResponse
import ch.brickinventoryapp.contract.GuestValuationAcquisition
import ch.brickinventoryapp.contract.GuestValuationMinifig
import ch.brickinventoryapp.contract.GuestValuationMinifigsResponse
import ch.brickinventoryapp.contract.GuestValuationPart
import ch.brickinventoryapp.contract.GuestValuationPartsResponse
import ch.brickinventoryapp.contract.GuestValuationSet
import ch.brickinventoryapp.contract.GuestValuationSetsResponse
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.DayChangeView
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.OverviewCardsView
import ch.brickinventoryapp.model.domain.OverviewExcludedView
import ch.brickinventoryapp.model.domain.OverviewPositionsView
import ch.brickinventoryapp.model.domain.OverviewSectionsView
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.PriceRangeView
import ch.brickinventoryapp.model.domain.PriceService
import ch.brickinventoryapp.model.domain.SectionSumView
import ch.brickinventoryapp.model.domain.ValuationPurchaseView
import ch.brickinventoryapp.model.domain.ValuationSetView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.domain.asMoneyRequired
import ch.brickinventoryapp.model.util.parseInstant

// The guest's finances in the owner's views; what the share hides stays null.

/** Purchase sums the share hides come as null; the owner's cards take amounts, so they read as zero there. */
public fun GuestFinanceOverviewResponse.asView(): FinanceOverviewView = FinanceOverviewView(
    asOf = parseInstant(asOf),
    currency = CurrencyCode(currency),
    pricesOldestAt = parseInstant(pricesOldestAt),
    cards = OverviewCardsView(
        cards.costBasis.asMoney(),
        cards.marketValue.asMoneyRequired(),
        cards.pnlAmount.asMoney(),
        cards.pnlPercent,
        cards.totalPaid.asMoney() ?: Money.NULL,
        cards.totalMarketValue.asMoneyRequired(),
        cards.costPartial,
        cards.valuePartial,
    ),
    positions = OverviewPositionsView(
        positions.total,
        positions.valued,
        positions.withoutMarketPrice,
        positions.withoutPurchasePrice,
        positions.estimatedPurchasePrices,
        positions.foreignCurrencyPurchases,
    ),
    excluded = OverviewExcludedView(
        excluded.withoutMarketPriceCost.asMoney() ?: Money.NULL,
        excluded.withoutPurchasePriceValue.asMoneyRequired(),
    ),
    sections = OverviewSectionsView(
        SectionSumView(sections.sets.purchase.asMoney() ?: Money.NULL, sections.sets.value.asMoneyRequired()),
        SectionSumView(sections.parts.purchase.asMoney() ?: Money.NULL, sections.parts.value.asMoneyRequired()),
        SectionSumView(sections.figs.purchase.asMoney() ?: Money.NULL, sections.figs.value.asMoneyRequired()),
    ),
    priceRange = priceRange?.let { PriceRangeView(it.min.asMoneyRequired(), it.avg.asMoneyRequired(), it.max.asMoneyRequired()) },
    chart = chart.asView(),
    dayChange = dayChange?.let { DayChangeView(it.amount.asMoneyRequired(), it.percent) },
    priceService = PriceService.from(priceService),
    olderPriceService = PriceService.older(olderPriceService),
)

private fun GuestValuationAcquisition.asView(index: Int) = ValuationPurchaseView(
    id = index,
    condition = Condition.from(condition) ?: Condition.NEW,
    quantity = quantity,
    purchasePrice = purchasePrice.asMoney(),
    avgPrice = avgPrice.asMoney(),
    valueTotal = valueTotal.asMoney(),
    pnlPercent = pnlPercent,
    createdAt = parseInstant(createdAt),
    purchaseTotal = purchaseTotal.asMoney(),
)

private fun List<GuestValuationAcquisition>.asViews() = mapIndexed { i, a -> a.asView(i) }

public fun GuestValuationSet.asView(): ValuationSetView = ValuationSetView(
    setNumber = setNumber,
    addedAt = parseInstant(addedAt),
    name = name,
    year = year,
    quantity = quantity,
    imageLocal = imageLocal,
    imageUrl = imageUrl,
    avgPrice = avgPrice.asMoney(),
    qtyAvgPrice = qtyAvgPrice.asMoney(),
    valueTotal = valueTotal.asMoney(),
    pnlPercent = pnlPercent,
    purchasePrice = purchasePrice.asMoney(),
    noPrice = noPrice,
    acquisitions = acquisitions.asViews(),
    mixed = conditions.toSet().size > 1,
    error = error,
    purchaseTotal = purchaseTotal.asMoney(),
)

public fun GuestValuationSetsResponse.asView(): ValuationView = ValuationView(
    currency = CurrencyCode(currency),
    sets = sets.map { it.asView() },
)

public fun GuestValuationPart.asView(): ManualPartView = ManualPartView(
    partNumber = partNumber,
    blPartNumber = blPartNumber,
    partName = partName,
    colorId = colorId,
    colorName = colorName,
    colorHex = colorHex,
    quantity = quantity,
    imageUrl = imageUrl,
    imageLocal = imageLocal,
    purchasePrice = purchasePrice.asMoney(),
    avgPrice = avgPrice.asMoney(),
    pnlPercent = pnlPercent,
    valueTotal = valueTotal.asMoney(),
    condition = Condition.from(condition),
    conditions = conditions(conditions),
    acquisitions = acquisitions.asViews(),
    purchaseTotal = purchaseTotal.asMoney(),
)

public fun GuestValuationPartsResponse.asView(): PartsValuationView = PartsValuationView(
    currency = CurrencyCode(currency),
    // A guest's rows carry no entry id; the position keeps the owner's row keys apart.
    parts = parts.mapIndexed { i, p -> p.asView().copy(id = i + 1) },
    valueTotal = valueTotal.asMoney(),
)

public fun GuestValuationMinifig.asView(): ManualMinifigView = ManualMinifigView(
    figNumber = figNumber,
    blFigNumber = blFigNumber,
    figName = figName,
    quantity = quantity,
    imageUrl = imageUrl,
    imageLocal = imageLocal,
    purchasePrice = purchasePrice.asMoney(),
    avgPrice = avgPrice.asMoney(),
    pnlPercent = pnlPercent,
    valueTotal = valueTotal.asMoney(),
    condition = Condition.from(condition),
    conditions = conditions(conditions),
    acquisitions = acquisitions.asViews(),
    purchaseTotal = purchaseTotal.asMoney(),
)

public fun GuestValuationMinifigsResponse.asView(): FiguresValuationView = FiguresValuationView(
    currency = CurrencyCode(currency),
    figs = figs.mapIndexed { i, f -> f.asView().copy(id = i + 1) },
    valueTotal = valueTotal.asMoney(),
)
