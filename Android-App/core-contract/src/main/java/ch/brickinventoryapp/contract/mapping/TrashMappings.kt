package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.TrashEntry
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.TrashItemView
import ch.brickinventoryapp.model.util.parseInstant

/**
 * The kinds in both spellings: a server answers `part`/`minifig` from X-App-Api 3 on, an older one or stored rows
 * the German `teil`/`figur` (docs/architecture.md, schedule of the trash kinds).
 */
private val TRASH_KINDS = mapOf(
    "set" to ItemKind.SET,
    "part" to ItemKind.PART,
    "minifig" to ItemKind.FIG,
    "teil" to ItemKind.PART,
    "figur" to ItemKind.FIG,
)

public fun TrashEntry.asView(): TrashItemView = TrashItemView(
    id = id,
    kind = TRASH_KINDS[type],
    number = number,
    label = label,
    count = count,
    purgeAt = parseInstant(purgeAt),
    colorName = colorName.ifEmpty { null },
)
