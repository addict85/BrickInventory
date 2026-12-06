package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.FigValuationItem
import ch.brickinventoryapp.contract.Minifig
import ch.brickinventoryapp.contract.MinifigStats
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.MinifigsMetricsView
import ch.brickinventoryapp.model.domain.Origin
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.util.parseInstant

public fun Minifig.asView(): FigureView = FigureView(
    figNumber = figNumber,
    condition = condition,
    conditions = conditions,
    owners = owners.map { it.asView() },
    avgPurchasePrice = avgPurchasePrice.asMoney(),
    figName = figName,
    quantity = quantity,
    totalQuantity = totalQuantity,
    imageUrl = imageUrl,
    imageLocal = imageLocal,
    source = Origin.from(source),
    setAddedAt = parseInstant(setAddedAt),
)

public fun MinifigStats.asView(): MinifigsMetricsView = MinifigsMetricsView(
    types = types,
    totalQuantity = totalQuantity,
    manual = manual,
)

public fun FigValuationItem.asView(): ManualMinifigView = ManualMinifigView(
    id = id,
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
    pnlPercent = pnlPercent,
    valueTotal = valueTotal.asMoney(),
    condition = condition,
    conditions = conditions,
    userId = userId,
    owners = owners.map { it.asView() },
    acquisitions = acquisitions.map { it.asView() },
    storage = storage,
    purchaseTotal = purchaseTotal.asMoney(),
    version = version.ifBlank { null },
)
