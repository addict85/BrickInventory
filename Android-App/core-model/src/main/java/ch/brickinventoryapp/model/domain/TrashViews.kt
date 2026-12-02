package ch.brickinventoryapp.model.domain

import java.time.Instant

/**
 * One entry of the server's trash: a deleted set, manually captured part or figure that can
 * come back until [purgeAt] (null without a readable date). [kind] is null for a kind this app
 * does not know yet; the row still shows, only without its icon. [colorName] is a part's colour
 * in English (null without one), for the screen to translate.
 */
public data class TrashItemView(
    val id: Int,
    val kind: ItemKind?,
    val number: String,
    val label: String?,
    val count: Int,
    val purgeAt: Instant?,
    val colorName: String? = null,
)
