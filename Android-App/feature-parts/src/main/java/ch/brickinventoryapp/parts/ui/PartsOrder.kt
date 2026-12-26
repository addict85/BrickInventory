package ch.brickinventoryapp.parts.ui

import ch.brickinventoryapp.model.domain.PartView
import java.text.CollationKey
import java.text.Collator
import java.util.Locale

/** A part with its texts' collation keys, computed once per text instead of once per comparison. */
private class Keyed(val part: PartView, val color: CollationKey?, val name: CollationKey?)

/**
 * The same keys as the server (`src/parts/repository/partsList.ts`, orderSql), so that the store sorts the same
 * way as the web app without network. The last key makes the order unambiguous. One instance per screen: it keeps the
 * keys, so sorting again after one changed part collates that part alone.
 */
internal class PartsSorter {
    // German, not the app language: the offline order must equal the server's and the PDF's ('de'),
    // which do not change with the language the person reads the app in. Keys instead of collator.compare:
    // a 20,000-part stock needs about 300,000 comparisons, and each would collate both texts again.
    private val collator = Collator.getInstance(Locale.GERMAN)
    private var keys: Map<String, CollationKey> = emptyMap()

    fun sorted(parts: List<PartView>, order: PartsFilter.Order): List<PartView> {
        // Only the texts of this list stay, or a filter typed letter by letter would pile up keys.
        val used = HashMap<String, CollationKey>()
        fun key(text: String?) = text?.let { t -> used.getOrPut(t) { keys[t] ?: collator.getCollationKey(t) } }
        val keyed = parts.map { Keyed(it, key(it.colorName), key(it.partName)) }
        keys = used
        val text = nullsLast<CollationKey>()
        val color = compareBy<Keyed, CollationKey?>(text) { it.color }
        val name = compareBy<Keyed, CollationKey?>(text) { it.name }
        val number = compareBy<Keyed> { it.part.partNumber }.thenBy { it.part.colorId }
        return keyed.sortedWith(
            when (order) {
                PartsFilter.Order.COLOR -> color.then(name).then(number)
                PartsFilter.Order.NAME -> name.then(color).then(number)
                PartsFilter.Order.QUANTITY -> compareByDescending<Keyed> { it.part.totalQuantity }.then(name).then(number)
            }
        ).map { it.part }
    }
}

/**
 * [arrange] with its last result: the same list in the same order is not arranged again when only the refresh's state
 * or the list beside it moved. Rows that did not change are the same objects (IncrementalList), so comparing two long
 * lists costs one identity check per row.
 */
internal class LastArranged<T, O>(private val arrange: (List<T>, O) -> List<T>) {
    private var last: Triple<List<T>, O, List<T>>? = null

    operator fun invoke(list: List<T>, order: O): List<T> {
        last?.let { (l, o, result) -> if (o == order && l == list) return result }
        return arrange(list, order).also { last = Triple(list, order, it) }
    }
}
