package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.AccountName
import ch.brickinventoryapp.contract.Acquisition
import ch.brickinventoryapp.contract.AcquisitionTotals
import ch.brickinventoryapp.contract.HouseholdMember
import ch.brickinventoryapp.contract.Storage
import ch.brickinventoryapp.contract.StorageEntry
import ch.brickinventoryapp.model.domain.AccountView
import ch.brickinventoryapp.model.domain.LocationEntryView
import ch.brickinventoryapp.model.domain.LocationView
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.PurchaseSumsView
import ch.brickinventoryapp.model.domain.PurchaseView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.util.parseInstant

public fun HouseholdMember.asView(): MemberView = MemberView(
    id = id,
    username = username,
    isSelf = isSelf,
)

public fun AccountName.asView(): AccountView = AccountView(
    id = id,
    username = username,
)

public fun Acquisition.asView(): PurchaseView = PurchaseView(
    id = id,
    quantity = quantity,
    purchasePrice = purchasePrice.asMoney(),
    unitPrice = unitPrice.asMoney(),
    condition = condition,
    createdAt = parseInstant(createdAt),
    ownerUserId = ownerUserId,
    priceEstimated = priceEstimated,
    currency = currency,
)

public fun AcquisitionTotals.asView(): PurchaseSumsView = PurchaseSumsView(
    quantity = quantity,
    amount = amount.asMoney(),
    averagePrice = averagePrice.asMoney(),
)

public fun Storage.asView(): LocationView = LocationView(
    location = location,
    sets = sets,
    parts = parts,
    minifigs = minifigs ?: 0,
)

public fun StorageEntry.asView(): LocationEntryView = LocationEntryView(
    id = id,
    userId = userId,
    name = name,
)
