package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.TrashEntry
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.TrashItemView
import ch.brickinventoryapp.model.util.parseInstant

/** The kinds as the server stores them (src/inventory/trash.ts); renaming them there would void old entries. */
private val TRASH_KINDS = mapOf("set" to ItemKind.SET, "teil" to ItemKind.PART, "figur" to ItemKind.FIG)

public fun TrashEntry.asView(): TrashItemView = TrashItemView(
    id = id,
    kind = TRASH_KINDS[type],
    number = number,
    label = label,
    count = count,
    purgeAt = parseInstant(purgeAt),
    colorName = colorName.ifEmpty { null },
)
