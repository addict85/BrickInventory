package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.model.domain.Condition

// Fields every guest row carries alike: conditions as words, and the image of an older server.

internal fun conditions(words: List<String>) = words.mapNotNull { Condition.from(it) }

/** The server's own path, or the older `image` field, which is either a path or a foreign address. */
internal fun local(imageLocal: String?, image: String?) = imageLocal ?: image?.takeIf { it.startsWith("/") }

internal fun foreign(imageUrl: String?, image: String?) = imageUrl ?: image?.takeUnless { it.startsWith("/") }
