package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.BrickLinkRef
import ch.brickinventoryapp.contract.Instruction
import ch.brickinventoryapp.contract.SetItem
import ch.brickinventoryapp.contract.WantedItem
import ch.brickinventoryapp.contract.WantedItemAlert
import ch.brickinventoryapp.model.domain.BrickLinkView
import ch.brickinventoryapp.model.domain.InstructionView
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.domain.WantedItemAlarmView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.domain.asMoneyRequired
import ch.brickinventoryapp.model.util.parseInstant

public fun SetItem.asView(): SetView = SetView(
    setNumber = setNumber,
    name = name,
    year = year,
    theme = theme,
    pieces = pieces,
    minifigs = minifigs,
    quantity = quantity,
    imageUrl = imageUrl,
    imageLocal = imageLocal,
    addedAt = parseInstant(addedAt),
    condition = condition,
    storage = storage,
    conditions = conditions,
    owners = owners.map { it.asView() },
    maxPurchasePrice = maxPurchasePrice.asMoney(),
    avgPurchasePrice = avgPurchasePrice.asMoney(),
    usedCount = usedCount,
    instructions = instructions.map { it.asView() },
    bricklink = bricklink?.asView(),
    priceComparisonUrl = priceComparisonUrl,
    missingParts = missingParts,
)

public fun Instruction.asView(): InstructionView = InstructionView(
    id = id,
    url = url,
    description = description,
    localPath = localPath,
    isManual = isManual,
)

public fun BrickLinkRef.asView(): BrickLinkView = BrickLinkView(
    type = type,
    number = number,
    url = url,
    exact = exact,
    resolved = resolved,
)

public fun WantedItem.asView(): WantedItemView = WantedItemView(
    setNumber = setNumber,
    condition = condition,
    createdAt = parseInstant(createdAt),
    userId = userId,
    name = name,
    year = year,
    numParts = numParts,
    imageUrl = imageUrl,
    imageLocal = imageLocal,
    marketPrice = marketPrice.asMoney(),
    currency = currency,
    owned = owned,
    alarm = alarm?.asView(),
    priceComparisonUrl = priceComparisonUrl,
)

public fun WantedItemAlert.asView(): WantedItemAlarmView = WantedItemAlarmView(
    direction = direction,
    threshold = threshold.asMoneyRequired(),
    triggered = triggered,
)
