package ch.brickinventoryapp.parts.ui

import ch.brickinventoryapp.model.domain.PartView
import java.text.CollationKey
import java.text.Collator
import java.util.Locale

/** A part with its texts' collation keys, computed once per part instead of once per comparison. */
private class Keyed(val part: PartView, val color: CollationKey?, val name: CollationKey?)

/**
 * The same keys as the server (`src/parts/repository/partsList.ts`, orderSql), so that the store sorts the same
 * way as the web app without network. The last key makes the order unambiguous.
 */
internal fun sorted(parts: List<PartView>, order: PartsFilter.Order): List<PartView> {
    // German, not the app language: the offline order must equal the server's and the PDF's ('de'),
    // which do not change with the language the person reads the app in. Keys instead of collator.compare:
    // a 20,000-part stock needs about 300,000 comparisons, and each would collate both texts again.
    val collator = Collator.getInstance(Locale.GERMAN)
    val text = nullsLast<CollationKey>()
    val color = compareBy<Keyed, CollationKey?>(text) { it.color }
    val name = compareBy<Keyed, CollationKey?>(text) { it.name }
    val number = compareBy<Keyed> { it.part.partNumber }.thenBy { it.part.colorId }
    val keyed = parts.map { Keyed(it, it.colorName?.let(collator::getCollationKey), it.partName?.let(collator::getCollationKey)) }
    return keyed.sortedWith(
        when (order) {
            PartsFilter.Order.COLOR -> color.then(name).then(number)
            PartsFilter.Order.NAME -> name.then(color).then(number)
            PartsFilter.Order.QUANTITY -> compareByDescending<Keyed> { it.part.totalQuantity }.then(name).then(number)
        }
    ).map { it.part }
}
