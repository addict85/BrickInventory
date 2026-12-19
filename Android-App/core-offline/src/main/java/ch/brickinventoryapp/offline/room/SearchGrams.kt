package ch.brickinventoryapp.offline.room

import androidx.room.Entity
import androidx.room.Fts4

/**
 * The search index of `stock` (since version 7): per row every three-character piece of its search text. FTS4 finds
 * the rows holding all pieces of a search at once; `LIKE` then only checks those. That keeps the server's
 * „contains“ (`likeSearch.ts`) exactly, also inside a word („001“ in „3001pr0001“), which plain FTS tokens
 * would miss; a search shorter than three characters stays with `LIKE` alone.
 */
@Fts4(notIndexed = ["area", "kind", "key"])
@Entity(tableName = "stock_grams")
internal data class InventoryGrams(val area: String, val kind: String, val key: String, val grams: String)

/** Each piece as hex of its UTF-8 bytes: FTS4's tokenizer would split pieces with spaces or punctuation. */
internal fun searchGrams(searchText: String): String =
    searchText.split('\n').flatMap { field -> (0..field.length - GRAM).map { field.substring(it, it + GRAM) } }
        .distinct().joinToString(" ", transform = ::hexToken)

/** The MATCH query for [search] (lowercased as the rows are), or null when it is too short for a piece. */
internal fun gramQuery(search: String?): String? {
    val s = search?.lowercase() ?: return null
    if (s.length < GRAM || '\n' in s) return null
    // A few pieces narrow enough; FTS4 joins them with AND, LIKE checks the rest.
    return (0..s.length - GRAM).map { s.substring(it, it + GRAM) }.distinct().take(MAX_PIECES).joinToString(" ", transform = ::hexToken)
}

private fun hexToken(piece: String): String = "g" + piece.toByteArray(Charsets.UTF_8).joinToString("") { "%02x".format(it) }

private const val GRAM = 3
private const val MAX_PIECES = 12

internal fun gramsOf(row: InventoryRow): InventoryGrams? =
    row.searchText.takeIf { it.length >= GRAM }?.let { InventoryGrams(row.area, row.kind, row.key, searchGrams(it)) }
