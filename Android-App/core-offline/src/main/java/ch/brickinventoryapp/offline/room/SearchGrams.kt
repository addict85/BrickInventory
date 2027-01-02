package ch.brickinventoryapp.offline.room

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.Fts4
import androidx.room.PrimaryKey
import ch.brickinventoryapp.offline.fnv64

/**
 * The search index of `stock` (since version 7): per row every three-character piece of its search text. FTS4 finds
 * the rows holding all pieces, `LIKE` checks only those. That keeps the server's „contains“ (`likeSearch.ts`) also
 * inside a word („001“ in „3001pr0001“); a shorter search stays with `LIKE` alone. [id] (FTS4's docid, since version 9)
 * follows from the row's key: by any other column FTS4 finds an entry only by reading the whole index.
 */
@Fts4(notIndexed = ["area", "kind", "key"])
@Entity(tableName = "stock_grams")
internal data class InventoryGrams(
    @PrimaryKey @ColumnInfo(name = "rowid") val id: Long,
    val area: String,
    val kind: String,
    val key: String,
    val grams: String,
)

/** The docid of a row's index entry. It lies on the devices: another formula needs a migration that refills the index. */
internal fun gramsId(area: String, kind: String, key: String): Long = fnv64("$area\n$kind\n$key")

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

/** By table: adopting a large stock makes hundreds of thousands of pieces, and a format call per byte held the write lock. */
private fun hexToken(piece: String): String {
    val bytes = piece.toByteArray(Charsets.UTF_8)
    val token = StringBuilder(1 + 2 * bytes.size).append('g')
    for (b in bytes) token.append(HEX[b.toInt() shr 4 and 0xf]).append(HEX[b.toInt() and 0xf])
    return token.toString()
}

private const val HEX = "0123456789abcdef"

private const val GRAM = 3
private const val MAX_PIECES = 12

internal fun gramsOf(row: InventoryRow): InventoryGrams? =
    row.takeIf { it.hasGrams() }
        ?.let { InventoryGrams(gramsId(it.area, it.kind, it.key), it.area, it.kind, it.key, searchGrams(it.searchText)) }

/** Only a search text this long has pieces, so only such a row has an entry to delete. */
internal fun InventoryRow.hasGrams(): Boolean = searchText.length >= GRAM
