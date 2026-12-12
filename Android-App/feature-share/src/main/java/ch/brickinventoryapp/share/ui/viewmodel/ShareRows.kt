package ch.brickinventoryapp.share.ui.viewmodel

import ch.brickinventoryapp.dataapi.share.SharePage
import ch.brickinventoryapp.dataapi.share.SharedMinifig
import ch.brickinventoryapp.dataapi.share.SharedPart
import ch.brickinventoryapp.dataapi.share.SharedSet
import ch.brickinventoryapp.dataapi.share.SharedWanted

// The shared rows in one display shape: a list screen draws them alike, whatever view they come from.

@JvmName("setRows")
internal fun SharePage<SharedSet>.asRows(): List<ShareRow> = rows.map {
    ShareRow(
        key = it.setNumber,
        title = it.name ?: it.setNumber,
        number = it.setNumber,
        details = listOfNotNull(it.year?.toString(), it.theme, it.condition),
        quantity = it.quantity,
        image = it.image,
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
    ShareRow(it.figNumber, it.name ?: it.figNumber, it.figNumber, listOfNotNull(it.condition), it.quantity, it.image)
}

@JvmName("wantedRows")
internal fun SharePage<SharedWanted>.asRows(): List<ShareRow> = rows.map {
    ShareRow(
        key = "${it.setNumber}/${it.condition}",
        title = it.name ?: it.setNumber,
        number = it.setNumber,
        details = listOfNotNull(it.year?.toString(), it.condition),
        image = it.image,
        price = it.marketPrice,
    )
}
