package ch.brickinventoryapp.catalog.ui

import ch.brickinventoryapp.ui.TabTarget
import kotlinx.serialization.Serializable

/** The catalog's destinations. */
@Serializable
public sealed interface CatalogTarget {
    @Serializable public data object Catalog : CatalogTarget, TabTarget {
        override val rollKey: String get() = "catalog"
    }

    /** [add]: opened from a card's plus, the add dialog is open from the start. */
    @Serializable public data class CatalogDetail(val setNumber: String, val add: Boolean = false) : CatalogTarget

    /**
     * List and detail as a sub-graph: both fetch their ViewModel at its entry,
     * so the list sees "I own this" from the detail. No destination.
     */
    @Serializable public data object Area
}
