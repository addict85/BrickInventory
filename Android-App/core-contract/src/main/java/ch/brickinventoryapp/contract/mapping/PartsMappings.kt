package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.ComponentHeader
import ch.brickinventoryapp.contract.Part
import ch.brickinventoryapp.contract.PartValuationItem
import ch.brickinventoryapp.contract.PartsCategory
import ch.brickinventoryapp.contract.PartsFilterColor
import ch.brickinventoryapp.contract.PartsStats
import ch.brickinventoryapp.contract.StockLocation
import ch.brickinventoryapp.contract.UsingSet
import ch.brickinventoryapp.contract.UsingSetsResponse
import ch.brickinventoryapp.contract.ValuationAcquisition
import ch.brickinventoryapp.model.domain.CategoryView
import ch.brickinventoryapp.model.domain.ComponentHeaderView
import ch.brickinventoryapp.model.domain.FilterColorView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.PartsMetricsView
import ch.brickinventoryapp.model.domain.StockLocationView
import ch.brickinventoryapp.model.domain.UsageView
import ch.brickinventoryapp.model.domain.UsingSetView
import ch.brickinventoryapp.model.domain.ValuationPurchaseView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.util.parseInstant

public fun Part.asView(): PartView = PartView(
    partNumber = partNumber,
    blPartNumber = blPartNumber,
    partName = partName,
    colorId = colorId,
    blColorId = blColorId,
    colorName = colorName,
    colorHex = colorHex,
    categoryName = categoryName,
    imageUrl = imageUrl,
    imageLocal = imageLocal,
    totalQuantity = totalQuantity,
    inSets = inSets,
    isSpare = isSpare,
)

/**
 * /parts/stats counts in total_parts only parts from sets, /stats both together;
 * without the sum collection and parts tab would show different numbers.
 */
public fun PartsStats.asView(): PartsMetricsView = PartsMetricsView(
    uniqueParts = uniqueParts,
    uniqueColors = uniqueColors,
    partsTotal = totalParts + (manualParts ?: 0),
    partsFromSets = if (manualParts != null) totalParts else null,
    partsSingle = manualParts,
)

public fun PartsFilterColor.asView(): FilterColorView = FilterColorView(
    colorName = colorName,
    colorHex = colorHex,
    uniqueParts = uniqueParts,
    totalQuantity = totalQuantity,
)

public fun PartsCategory.asView(): CategoryView = CategoryView(
    categoryName = categoryName,
    label = label,
    uniqueParts = uniqueParts,
    totalQuantity = totalQuantity,
)

public fun ComponentHeader.asView(): ComponentHeaderView = ComponentHeaderView(
    number = number,
    name = name,
    colorId = colorId,
    colorName = colorName,
    colorHex = colorHex,
    categoryName = categoryName,
    imageLocal = imageLocal,
    imageUrl = imageUrl,
    isSpare = isSpare,
    storage = storage,
    ownerIds = ownerIds,
    totalQuantity = totalQuantity,
)

public fun UsingSet.asView(): UsingSetView = UsingSetView(
    setNumber = setNumber,
    setName = setName,
    quantity = quantity,
    imageLocal = imageLocal,
    imageUrl = imageUrl,
    ownerUserId = ownerUserId,
)

public fun PartValuationItem.asView(): ManualPartView = ManualPartView(
    id = id,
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

public fun ValuationAcquisition.asView(): ValuationPurchaseView = ValuationPurchaseView(
    id = id,
    condition = condition,
    quantity = quantity,
    purchasePrice = purchasePrice.asMoney(),
    avgPrice = avgPrice.asMoney(),
    totalAvg = totalAvg,
    valueTotal = valueTotal.asMoney(),
    pnlPercent = pnlPercent,
    createdAt = parseInstant(createdAt),
    purchaseTotal = purchaseTotal.asMoney(),
)

public fun UsingSetsResponse.asView(): UsageView = UsageView(header = item?.asView(), sets = sets.map { it.asView() })

public fun StockLocation.asView(): StockLocationView = StockLocationView(location = location.asView(), default = default)
