package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.ValuationPurchaseView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.util.parseInstant

/** Row ↔ domain type of the manual parts and figures with their purchases; the valuation
 * (FinanceRows) carries the same rows. */
internal object ManualRows {
    fun purchase(a: ValuationPurchaseView) = ValuationPurchaseRow(
        id = a.id, condition = a.condition, quantity = a.quantity,
        purchasePrice = a.purchasePrice?.asDouble(), averagePrice = a.avgPrice?.asDouble(), totalAvg = a.totalAvg,
        valueTotal = a.valueTotal?.asDouble(), pnlPercent = a.pnlPercent, createdAt = time(a.createdAt),
        purchaseTotal = a.purchaseTotal?.asDouble()
    )

    fun purchase(row: ValuationPurchaseRow) = ValuationPurchaseView(
        id = row.id, condition = row.condition, quantity = row.quantity,
        purchasePrice = row.purchasePrice.asMoney(), avgPrice = row.averagePrice.asMoney(), totalAvg = row.totalAvg,
        valueTotal = row.valueTotal.asMoney(),
        pnlPercent = row.pnlPercent, createdAt = parseInstant(row.createdAt), purchaseTotal = row.purchaseTotal.asMoney()
    )

    fun manualPart(p: ManualPartView) = ManualPartRow(
        id = p.id, partNumber = p.partNumber, blPartNumber = p.blPartNumber,
        partName = p.partName, colorId = p.colorId, colorName = p.colorName, colorHex = p.colorHex, quantity = p.quantity,
        imageUrl = p.imageUrl,
        imageLocal = p.imageLocal, unitPrice = p.unitPrice?.asDouble(), purchasePrice = p.purchasePrice?.asDouble(),
        averagePurchasePrice = p.avgPurchasePrice?.asDouble(), averagePrice = p.avgPrice?.asDouble(),
        pnlPercent = p.pnlPercent, valueTotal = p.valueTotal?.asDouble(),
        condition = p.condition, conditions = p.conditions, accountId = p.userId, owner = p.owners.map(::account),
        acquisitions = p.acquisitions.map(::purchase), storage = p.storage, purchaseTotal = p.purchaseTotal?.asDouble(),
        version = p.version
    )

    fun manualPart(row: ManualPartRow) = ManualPartView(
        id = row.id, partNumber = row.partNumber, blPartNumber = row.blPartNumber,
        partName = row.partName, colorId = row.colorId, colorName = row.colorName, colorHex = row.colorHex, quantity = row.quantity,
        imageUrl = row.imageUrl,
        imageLocal = row.imageLocal, unitPrice = row.unitPrice.asMoney(), purchasePrice = row.purchasePrice.asMoney(),
        avgPurchasePrice = row.averagePurchasePrice.asMoney(), avgPrice = row.averagePrice.asMoney(),
        pnlPercent = row.pnlPercent, valueTotal = row.valueTotal.asMoney(),
        condition = row.condition, conditions = row.conditions, userId = row.accountId, owners = row.owner.map(::account),
        acquisitions = row.acquisitions.map(::purchase), storage = row.storage, purchaseTotal = row.purchaseTotal.asMoney(),
        version = row.version
    )

    fun manualMinifig(f: ManualMinifigView) = ManualMinifigRow(
        id = f.id, figNumber = f.figNumber, blFigNumber = f.blFigNumber,
        figName = f.figName, quantity = f.quantity, imageUrl = f.imageUrl, imageLocal = f.imageLocal, unitPrice = f.unitPrice?.asDouble(),
        purchasePrice = f.purchasePrice?.asDouble(), averagePurchasePrice = f.avgPurchasePrice?.asDouble(),
        averagePrice = f.avgPrice?.asDouble(), pnlPercent = f.pnlPercent,
        valueTotal = f.valueTotal?.asDouble(), condition = f.condition, conditions = f.conditions,
        accountId = f.userId, owner = f.owners.map(::account), acquisitions = f.acquisitions.map(::purchase), storage = f.storage,
        purchaseTotal = f.purchaseTotal?.asDouble(), version = f.version
    )

    fun manualMinifig(row: ManualMinifigRow) = ManualMinifigView(
        id = row.id, figNumber = row.figNumber, blFigNumber = row.blFigNumber,
        figName = row.figName, quantity = row.quantity, imageUrl = row.imageUrl, imageLocal = row.imageLocal,
        unitPrice = row.unitPrice.asMoney(),
        purchasePrice = row.purchasePrice.asMoney(), avgPurchasePrice = row.averagePurchasePrice.asMoney(),
        avgPrice = row.averagePrice.asMoney(), pnlPercent = row.pnlPercent,
        valueTotal = row.valueTotal.asMoney(), condition = row.condition, conditions = row.conditions, userId = row.accountId,
        owners = row.owner.map(::account), acquisitions = row.acquisitions.map(::purchase), storage = row.storage,
        purchaseTotal = row.purchaseTotal.asMoney(), version = row.version
    )
}
