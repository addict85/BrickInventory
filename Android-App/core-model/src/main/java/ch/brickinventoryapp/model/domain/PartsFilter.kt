package ch.brickinventoryapp.model.domain

import java.io.Serializable

/**
 * The color choice of the parts filter. The server filters by the color name (`color=`), therefore
 * the choice carries the name; „all“ is a choice of its own instead of an empty text. Serializable,
 * because the parts filter lies in the SavedStateHandle.
 */
public sealed interface ColorPicker : Serializable {
    public data object All : ColorPicker

    public data class Color(val name: String) : ColorPicker

    /** The value for query and store; null means all. */
    public val value: String? get() = (this as? Color)?.name

    public companion object {
        public fun from(text: String?): ColorPicker = text?.takeIf { it.isNotBlank() }?.let(::Color) ?: All
    }
}

/** The category choice; chosen is the server's value (`category_name`), not the label. */
public sealed interface CategoryChoice : Serializable {
    public data object All : CategoryChoice

    public data class Category(val name: String) : CategoryChoice

    public val value: String? get() = (this as? Category)?.name

    public companion object {
        public fun from(text: String?): CategoryChoice = text?.takeIf { it.isNotBlank() }?.let(::Category) ?: All
    }
}
