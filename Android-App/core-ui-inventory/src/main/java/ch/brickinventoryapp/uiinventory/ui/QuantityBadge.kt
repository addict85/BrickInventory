package ch.brickinventoryapp.uiinventory.ui

/**
 * The quantity badge, everywhere „×3“: under review, „3×“ (from a set) and
 * „×3“ (manual, gallery, finances) read side by side like two different pieces of information.
 * Two names remain, so callers say where the quantity comes from.
 */
public fun quantityManual(quantity: Int): String = "×$quantity"

public fun quantityFromSet(quantity: Int): String = quantityManual(quantity)
