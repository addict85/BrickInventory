package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.GuestComponentResponse
import ch.brickinventoryapp.contract.GuestManualMinifig
import ch.brickinventoryapp.contract.GuestManualPart
import ch.brickinventoryapp.contract.GuestMinifig
import ch.brickinventoryapp.contract.GuestPart
import ch.brickinventoryapp.contract.GuestPartsStatsResponseStats
import ch.brickinventoryapp.model.domain.ComponentHeaderView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.Origin
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.PartsMetricsView
import ch.brickinventoryapp.model.domain.UsageView
import ch.brickinventoryapp.model.domain.UsingSetView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.util.parseInstant

// The guest's parts and minifigures in the owner's views.

public fun GuestPart.asView(): PartView = PartView(
    partNumber = partNumber,
    blPartNumber = blPartNumber,
    partName = partName,
    colorId = colorId,
    colorName = colorName,
    colorHex = colorHex,
    categoryName = categoryName,
    imageUrl = foreign(imageUrl, image),
    imageLocal = local(imageLocal, image),
    // An older server counts only `quantity`.
    totalQuantity = totalQuantity.takeIf { it > 0 } ?: quantity,
    inSets = inSets,
    isSpare = isSpare,
)

/** Like the owner's: the total holds parts from sets and single ones together. */
public fun GuestPartsStatsResponseStats.asView(): PartsMetricsView = PartsMetricsView(
    uniqueParts = uniqueParts,
    uniqueColors = uniqueColors,
    partsTotal = totalParts + manualParts,
    partsFromSets = totalParts,
    partsSingle = manualParts,
)

public fun GuestMinifig.asView(): FigureView = FigureView(
    figNumber = figNumber,
    condition = Condition.from(condition),
    conditions = conditions(conditions),
    figName = figName,
    quantity = quantity,
    totalQuantity = totalQuantity,
    imageUrl = foreign(imageUrl, image),
    imageLocal = local(imageLocal, image),
    source = Origin.from(source),
    setAddedAt = parseInstant(setAddedAt),
)

public fun GuestManualPart.asView(): ManualPartView = ManualPartView(
    partNumber = partNumber,
    blPartNumber = blPartNumber,
    partName = partName,
    colorId = colorId,
    colorName = colorName,
    colorHex = colorHex,
    quantity = quantity,
    imageUrl = imageUrl,
    imageLocal = imageLocal,
    unitPrice = unitPrice.asMoney(),
    purchasePrice = purchasePrice.asMoney(),
    avgPurchasePrice = avgPurchasePrice.asMoney(),
    avgPrice = avgPrice.asMoney(),
    condition = Condition.from(condition),
    conditions = conditions(conditions),
)

public fun GuestManualMinifig.asView(): ManualMinifigView = ManualMinifigView(
    figNumber = figNumber,
    blFigNumber = blFigNumber,
    figName = figName,
    quantity = quantity,
    imageUrl = imageUrl,
    imageLocal = imageLocal,
    unitPrice = unitPrice.asMoney(),
    purchasePrice = purchasePrice.asMoney(),
    avgPurchasePrice = avgPurchasePrice.asMoney(),
    avgPrice = avgPrice.asMoney(),
    condition = Condition.from(condition),
    conditions = conditions(conditions),
)

public fun GuestComponentResponse.asView(): UsageView = UsageView(
    header = item.let {
        ComponentHeaderView(
            number = it.number,
            name = it.name,
            colorId = it.colorId,
            colorName = it.colorName,
            colorHex = it.colorHex,
            categoryName = it.categoryName,
            imageLocal = local(it.imageLocal, it.image),
            imageUrl = foreign(it.imageUrl, it.image),
            isSpare = it.isSpare,
            totalQuantity = it.totalQuantity.takeIf { q -> q > 0 } ?: it.quantity,
        )
    },
    sets = sets.map {
        UsingSetView(
            setNumber = it.setNumber,
            setName = it.setName ?: it.name,
            quantity = it.quantity,
            imageLocal = local(it.imageLocal, it.image),
            imageUrl = foreign(it.imageUrl, it.image),
        )
    },
)
