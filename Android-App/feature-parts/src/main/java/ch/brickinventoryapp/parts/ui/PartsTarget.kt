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

    @Serializable public data object PartsList : PartsTarget

    /** Detail of a manually entered part or figure. */
    @Serializable public data class ManualItemDetail(
        val kind: ItemKind,
        val id: String,
        val colorId: Int = NO_COLOR,
        val title: String,
    ) : PartsTarget
}
