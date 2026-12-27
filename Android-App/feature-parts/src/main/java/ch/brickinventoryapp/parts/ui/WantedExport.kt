package ch.brickinventoryapp.parts.ui

import ch.brickinventoryapp.dataapi.catalog.SetCatalogRepository
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.outcome.Outcome
import javax.inject.Inject

/**
 * A finished wanted list: its [files], how many [entries] they hold, and the parts left out because nobody knows
 * their BrickLink color ([withoutColor], by number and color name); a guessed color would order the wrong part.
 */
public data class WantedFiles(
    val files: List<String> = emptyList(),
    val entries: Int = 0,
    val withoutColor: List<String> = emptyList(),
)

/** Makes a BrickLink wanted list of the pieces missing in a build list, by the rules of the web's export. */
public class WantedExport @Inject constructor(private val catalog: SetCatalogRepository) {
    private data class Key(val figure: Boolean, val number: String, val color: Int?)
    private class Entry(var quantity: Int, val colorName: String?)

    public suspend fun files(parts: List<PlPart>, condition: Condition?): WantedFiles {
        val missing = parts.filter { it.missing > 0 }
        if (missing.isEmpty()) return WantedFiles()
        // Without the table only what names its own BrickLink color can go out; the rest is named.
        val colors = (catalog.getBlColors() as? Outcome.Success)?.data.orEmpty()
        val entries = LinkedHashMap<Key, Entry>()
        fun add(key: Key, quantity: Int, colorName: String?) {
            entries.getOrPut(key) { Entry(0, colorName) }.quantity += quantity
        }
        for (p in missing) {
            if (!p.isFig) {
                add(Key(false, p.blPartNumber ?: p.partNumber, p.blColorId ?: colors[p.colorId]), p.missing, p.colorName)
                continue
            }
            val single = (catalog.getMinifigParts(p.partNumber) as? Outcome.Success)?.data.orEmpty()
            // A figure whose parts nobody knows goes on the list as a whole.
            if (single.isEmpty()) add(Key(true, p.partNumber, null), p.missing, null)
            for (s in single) {
                val number = s.blPartNumber?.ifBlank { null } ?: s.partNumber
                add(Key(false, number, s.blColorId ?: colors[s.colorId]), s.totalQuantity.coerceAtLeast(1) * p.missing, s.colorName)
            }
        }
        val (unknown, known) = entries.entries.partition { !it.key.figure && it.key.color == null }
        val items = known.map { (k, e) -> WantedXmlItem(k.number, e.quantity, k.color, k.figure, condition?.identifier) }
        return WantedFiles(
            wantedXml(items),
            items.size,
            unknown.map { (k, e) -> if (e.colorName.isNullOrBlank()) k.number else "${k.number} (${e.colorName})" }
        )
    }
}
