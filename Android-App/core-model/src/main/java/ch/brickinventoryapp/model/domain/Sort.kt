package ch.brickinventoryapp.model.domain

/**
 * The sort orders of the lists, one type per list: the server keeps one table each (SET_SORTS, MERK_SORTS,
 * catalog), and a value of one does not apply in the other. On the wire and in the store stands the
 * [SetSort.identifier]; unknown reads as the default, the way the server treats an unknown value.
 */

public enum class SetSort(public val identifier: String) {
    NEWEST("added_desc"),
    OLDEST("added_asc"),
    NAME("name_asc"),
    NUMBER("num_asc"),
    YEAR("year_desc"),
    PRICE_DESCENDING("price_desc"),
    PRICE_ASCENDING("price_asc"),
    QUANTITY_DESCENDING("qty_desc"),
    QUANTITY_ASCENDING("qty_asc");

    public companion object {
        public val DEFAULT: SetSort = NEWEST
        public fun from(identifier: String?): SetSort = entries.firstOrNull { it.identifier == identifier } ?: DEFAULT
    }
}

/** The periods of the finance chart, by the server's name; a stored name of an older app falls back to [DEFAULT]. */
public enum class ChartPeriod(public val identifier: String) {
    WEEK("week"),
    MONTH("month"),
    YEAR("year"),
    MAX("max");

    public companion object {
        public val DEFAULT: ChartPeriod = MONTH
        public fun from(identifier: String?): ChartPeriod = entries.firstOrNull { it.identifier == identifier } ?: DEFAULT
    }
}

/** The sort orders of the wishlist (MERK_SORTS): without quantity, the price is the market price. */
public enum class WantedSort(public val identifier: String) {
    NEWEST("added_desc"),
    OLDEST("added_asc"),
    NAME("name_asc"),
    NUMBER("num_asc"),
    YEAR("year_desc"),
    PRICE_DESCENDING("price_desc"),
    PRICE_ASCENDING("price_asc");

    public companion object {
        public val DEFAULT: WantedSort = NEWEST
        public fun from(identifier: String?): WantedSort = entries.firstOrNull { it.identifier == identifier } ?: DEFAULT
    }
}

/** The sort orders of the catalog; sorted by year it shows the year bar. */
public enum class CatalogSort(public val identifier: String, public val afterYear: Boolean = false) {
    YEAR_DESCENDING("year_desc", afterYear = true),
    YEAR_ASCENDING("year_asc", afterYear = true),
    NAME("name_asc"),
    NUMBER("num_asc"),
    PARTS_DESCENDING("parts_desc"),
    PARTS_ASCENDING("parts_asc");

    public companion object {
        public val DEFAULT: CatalogSort = YEAR_DESCENDING
        public fun from(identifier: String?): CatalogSort = entries.firstOrNull { it.identifier == identifier } ?: DEFAULT
    }
}

/**
 * The orders of the minifigures. Sorting happens in the app: the server delivers the
 * figures completely and by name, it knows no choice. NAME is its order.
 */
public enum class FigureOrder {
    NAME, NUMBER, QUANTITY;

    public fun sort(figures: List<FigureView>): List<FigureView> = when (this) {
        NAME -> figures
        NUMBER -> figures.sortedBy { it.figNumber.lowercase() }
        QUANTITY -> figures.sortedByDescending { it.totalQuantity ?: it.quantity }
    }

    public companion object {
        public val DEFAULT: FigureOrder = NAME
    }
}
