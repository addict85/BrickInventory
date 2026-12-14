package ch.brickinventoryapp.share.ui.viewmodel

import ch.brickinventoryapp.dataapi.share.SharePage
import ch.brickinventoryapp.dataapi.share.SharedMinifig
import ch.brickinventoryapp.dataapi.share.SharedPart
import ch.brickinventoryapp.dataapi.share.SharedSet
import ch.brickinventoryapp.dataapi.share.SharedWanted
import ch.brickinventoryapp.model.domain.Condition

// The shared rows in one display shape: a list screen draws them alike, whatever view they come from.

@JvmName("setRows")
internal fun SharePage<SharedSet>.asRows(): List<ShareRow> = rows.map {
    ShareRow(
        key = it.setNumber,
        title = it.name ?: it.setNumber,
        number = it.setNumber,
        details = listOfNotNull(it.year?.toString(), it.theme),
        quantity = it.quantity,
        image = it.image,
        condition = Condition.from(it.condition),
    )
}

@JvmName("partRows")
internal fun SharePage<SharedPart>.asRows(): List<ShareRow> = rows.map {
    ShareRow(
        key = "${it.partNumber}/${it.colorName}",
        title = it.name ?: it.partNumber,
        number = it.partNumber,
        details = listOfNotNull(it.colorName),
        quantity = it.quantity,
        image = it.image,
    )
}

@JvmName("minifigRows")
internal fun SharePage<SharedMinifig>.asRows(): List<ShareRow> = rows.map {
    ShareRow(
        key = it.figNumber,
        title = it.name ?: it.figNumber,
        number = it.figNumber,
        quantity = it.quantity,
        image = it.image,
        condition = Condition.from(it.condition),
    )
}

@JvmName("wantedRows")
internal fun SharePage<SharedWanted>.asRows(): List<ShareRow> = rows.map {
    ShareRow(
        key = "${it.setNumber}/${it.condition}",
        title = it.name ?: it.setNumber,
        number = it.setNumber,
        details = listOfNotNull(it.year?.toString()),
        image = it.image,
        price = it.marketPrice,
        condition = Condition.from(it.condition),
    )
}
