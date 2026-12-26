package ch.brickinventoryapp.data.repository

import ch.brickinventoryapp.contract.AddMinifigRequest
import ch.brickinventoryapp.contract.AddPartRequest
import ch.brickinventoryapp.contract.AddSetRequest
import ch.brickinventoryapp.contract.MissingPartsRequest
import ch.brickinventoryapp.contract.MissingPartsRequestMinifigsEntry
import ch.brickinventoryapp.contract.MissingPartsRequestPartsEntry
import ch.brickinventoryapp.contract.SetAggregate
import ch.brickinventoryapp.contract.UpdateManualItemRequest
import ch.brickinventoryapp.contract.WantedItemRequest
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.FigureEntry
import ch.brickinventoryapp.model.domain.MissingParts
import ch.brickinventoryapp.model.domain.PartEntry
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.model.domain.SetTotals
import ch.brickinventoryapp.model.domain.WantedRequest
import ch.brickinventoryapp.model.domain.asMoney

/*
 * The requests for the store's edits: the store holds domain values, only here does
 * the wire format arise from them, for the direct attempt as for sending from the outbox.
 */

public fun EntryRequest.asRequest(): AddSetRequest = AddSetRequest(
    setNumber = setNumber,
    quantity = quantity,
    purchasePrice = purchasePrice?.asDouble(),
    condition = condition,
    ownerUserId = owner,
    storage = storageLocation,
    currency = currency?.code,
    date = purchaseDate?.toString()
)

public fun WantedRequest.asRequest(): WantedItemRequest =
    WantedItemRequest(setNumber = setNumber, condition = condition, ownerUserId = owner)

public fun PartEntry.asRequest(): AddPartRequest = AddPartRequest(
    partNumber = number, colorId = colorId, colorName = colorName,
    colorHex = colorHex, quantity = quantity, unitPrice = unitPrice?.asDouble(), condition = condition, ownerUserId = owner,
    storage = storageLocation
)

public fun FigureEntry.asRequest(): AddMinifigRequest = AddMinifigRequest(
    figNumber = number,
    blFigNumber = blNumber,
    quantity = quantity,
    unitPrice = unitPrice?.asDouble(),
    condition = condition,
    ownerUserId = owner,
    storage = storageLocation
)

public fun QuantityChange.asRequest(): UpdateManualItemRequest = UpdateManualItemRequest(
    quantity = quantity,
    quantityDelta = step,
    unitPrice = unitPrice?.asDouble(),
    condition = condition,
    blFigNumber = blNumber
)

public fun MissingParts.asRequest(): MissingPartsRequest = MissingPartsRequest(
    parts = parts.map { (key, quantity) -> MissingPartsRequestPartsEntry(key.number, key.color, quantity) },
    minifigs = minifigs.map { (number, quantity) -> MissingPartsRequestMinifigsEntry(number, quantity) }
)

public fun SetAggregate.asSummary(): SetTotals = SetTotals(
    setNumber = setNumber,
    condition = condition,
    states = conditions,
    used = usedCount,
    highestPurchasePrice = maxPurchasePrice.asMoney(),
    averagePurchasePrice = avgPurchasePrice.asMoney()
)
