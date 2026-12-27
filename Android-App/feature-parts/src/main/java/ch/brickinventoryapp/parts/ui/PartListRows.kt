package ch.brickinventoryapp.parts.ui

import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.model.domain.WITHOUT_COLOR

// The rows of the temporary parts list. A file of its own without Compose, so that
// resolving a set (ui/PartList.kt) can be checked without a UI.

/** "10294" means "10294-1" — as everywhere a set number is typed. */
internal fun normalized(nr: String): String = if (nr.contains("-")) nr.trim() else "${nr.trim()}-1"

public data class PlSet(val setNumber: String, val name: String = "")

public data class PlPart(
    val partNumber: String,
    val blPartNumber: String? = null,
    val partName: String,
    val colorName: String,
    val colorHex: String?,
    val colorId: Int = WITHOUT_COLOR,
    val blColorId: Int? = null,
    val quantity: Int,
    val imageUrl: String?,
    val imageLocal: String? = null,
    val isFig: Boolean = false,
    /**
     * How many of these are in one's own stock — `null` as long as it has not
     * been queried.
     * `null` and `0` differ: not queried versus queried and none present.
     */
    val present: Int? = null,
) {
    /** Names the row, here as in what is stored for a set: Rebrickable's number and color. Figures have no color. */
    val key: PartialKey get() = PartialKey(partNumber, if (isFig) FIGURE_COLOR else colorId)

    /** How many pieces are missing; null [present] counts as none there. */
    val missing: Int get() = (quantity - (present ?: 0)).coerceAtLeast(0)

    private companion object {
        /** No Rebrickable color, so a figure never shares a part's key. */
        const val FIGURE_COLOR = -100
    }
}

/** The same groups with [present] in the row [key]; the others stay the same objects, so only that row is drawn anew. */
internal fun List<ColorGroup>.withPresent(key: PartialKey, present: Int): List<ColorGroup> = map { g ->
    if (g.parts.none { it.key == key }) g else g.copy(parts = g.parts.map { if (it.key == key) it.copy(present = present) else it })
}

internal val List<ColorGroup>.missing: Int get() = sumOf { g -> g.parts.sumOf(PlPart::missing) }

/** One color of the build list with its parts in order; minifigures form the group without color (null). */
public data class ColorGroup(val color: String?, val parts: List<PlPart>)
