package ch.brickinventoryapp.model.domain

import java.time.Instant

/**
 * One trash entry that can come back until [purgeAt]. [kind] is null for a kind this app does not know, the row still
 * shows; [colorName] is a part's colour in English, for the screen to translate.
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
