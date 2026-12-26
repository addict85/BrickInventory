package ch.brickinventoryapp.parts.ui

import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.NO_COLOR
import ch.brickinventoryapp.ui.TabTarget
import kotlinx.serialization.Serializable

/** The destinations of parts and minifigures. */
@Serializable
public sealed interface PartsTarget {
    @Serializable public data object Parts : PartsTarget, TabTarget {
        override val rollKey: String get() = "parts"
    }

    @Serializable public data object Minifigs : PartsTarget, TabTarget {
        override val rollKey: String get() = "minifigs"
    }

    /**
     * The build list; with a [setNumber] the one of this set, opened from its detail. A destination of its own then:
     * the list composed by hand stays with the page without a set.
     */
    @Serializable public data class PartsList(val setNumber: String? = null) : PartsTarget

    /** Detail of a manually entered part or figure. */
    @Serializable public data class ManualItemDetail(
        val kind: ItemKind,
        val id: String,
        val colorId: Int = NO_COLOR,
        val title: String,
    ) : PartsTarget
}
