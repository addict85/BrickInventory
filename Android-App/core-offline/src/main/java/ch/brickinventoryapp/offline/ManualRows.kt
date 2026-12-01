package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.ValuationPurchaseView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.util.parseInstant

/** Row ↔ domain type of the manual parts and figures with their purchases; the valuation
 * (FinanceRows) carries the same rows. */
internal object ManualRows {
    fun purchase(a: ValuationPurchaseView) = ValuationPurchaseRow(id = a.id, condition = a.condition, quantity = a.quantity,
        purchasePrice = a.purchasePrice?.asDouble(), priceCut = a.avgPrice?.asDouble(), totalAvg = a.totalAvg,
        valueTotal = a.valueTotal?.asDouble(), pnlPct = a.pnlPct, pnlPercent = a.pnlPercent, createdAt = time(a.createdAt),
        purchaseTotal = a.purchaseTotal?.asDouble())

    fun purchase(z: ValuationPurchaseRow) = ValuationPurchaseView(id = z.id, condition = z.condition, quantity = z.quantity,
        purchasePrice = z.purchasePrice.asMoney(), avgPrice = z.priceCut.asMoney(), totalAvg = z.totalAvg, valueTotal = z.valueTotal.asMoney(),
        pnlPct = z.pnlPct, pnlPercent = z.pnlPercent, createdAt = parseInstant(z.createdAt), purchaseTotal = z.purchaseTotal.asMoney())

    fun manualPart(p: ManualPartView) = ManualPartRow(id = p.id, partNumber = p.partNumber, blPartNumber = p.blPartNumber,
        partName = p.partName, colorId = p.colorId, colorName = p.colorName, colorHex = p.colorHex, quantity = p.quantity, imageUrl = p.imageUrl,
        imageLocal = p.imageLocal, unitPrice = p.unitPrice?.asDouble(), purchasePrice = p.purchasePrice?.asDouble(),
        purchasePriceCut = p.avgPurchasePrice?.asDouble(), quantitiesCutPrice = p.qtyAvgPrice?.asDouble(), priceCut = p.avgPrice?.asDouble(),
        pnlPct = p.pnlPct, pnlPercent = p.pnlPercent, displayValue = p.displayValue, valueTotal = p.valueTotal?.asDouble(),
        condition = p.condition, conditions = p.conditions, accountId = p.userId, owner = p.owners.map(::account),
        acquisitions = p.acquisitions.map(::purchase), storage = p.storage, purchaseTotal = p.purchaseTotal?.asDouble())

    fun manualPart(z: ManualPartRow) = ManualPartView(id = z.id, partNumber = z.partNumber, blPartNumber = z.blPartNumber,
        partName = z.partName, colorId = z.colorId, colorName = z.colorName, colorHex = z.colorHex, quantity = z.quantity, imageUrl = z.imageUrl,
        imageLocal = z.imageLocal, unitPrice = z.unitPrice.asMoney(), purchasePrice = z.purchasePrice.asMoney(),
        avgPurchasePrice = z.purchasePriceCut.asMoney(), qtyAvgPrice = z.quantitiesCutPrice.asMoney(), avgPrice = z.priceCut.asMoney(),
        pnlPct = z.pnlPct, pnlPercent = z.pnlPercent, displayValue = z.displayValue, valueTotal = z.valueTotal.asMoney(),
        condition = z.condition, conditions = z.conditions, userId = z.accountId, owners = z.owner.map(::account),
        acquisitions = z.acquisitions.map(::purchase), storage = z.storage, purchaseTotal = z.purchaseTotal.asMoney())

    fun manualMinifig(f: ManualMinifigView) = ManualMinifigRow(id = f.id, figNumber = f.figNumber, blFigNumber = f.blFigNumber,
        figName = f.figName, quantity = f.quantity, imageUrl = f.imageUrl, imageLocal = f.imageLocal, unitPrice = f.unitPrice?.asDouble(),
        purchasePrice = f.purchasePrice?.asDouble(), purchasePriceCut = f.avgPurchasePrice?.asDouble(),
        quantitiesCutPrice = f.qtyAvgPrice?.asDouble(), priceCut = f.avgPrice?.asDouble(), pnlPct = f.pnlPct, pnlPercent = f.pnlPercent,
        displayValue = f.displayValue, valueTotal = f.valueTotal?.asDouble(), condition = f.condition, conditions = f.conditions,
        accountId = f.userId, owner = f.owners.map(::account), acquisitions = f.acquisitions.map(::purchase), storage = f.storage,
        purchaseTotal = f.purchaseTotal?.asDouble())

    fun manualMinifig(z: ManualMinifigRow) = ManualMinifigView(id = z.id, figNumber = z.figNumber, blFigNumber = z.blFigNumber,
        figName = z.figName, quantity = z.quantity, imageUrl = z.imageUrl, imageLocal = z.imageLocal, unitPrice = z.unitPrice.asMoney(),
        purchasePrice = z.purchasePrice.asMoney(), avgPurchasePrice = z.purchasePriceCut.asMoney(), qtyAvgPrice = z.quantitiesCutPrice.asMoney(),
        avgPrice = z.priceCut.asMoney(), pnlPct = z.pnlPct, pnlPercent = z.pnlPercent, displayValue = z.displayValue,
        valueTotal = z.valueTotal.asMoney(), condition = z.condition, conditions = z.conditions, userId = z.accountId,
        owners = z.owner.map(::account), acquisitions = z.acquisitions.map(::purchase), storage = z.storage,
        purchaseTotal = z.purchaseTotal.asMoney())
}
