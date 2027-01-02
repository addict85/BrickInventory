package ch.brickinventoryapp.uistate

/**
 * An entry that did not go through and goes back into its form: a refused one in full, after a failed scan only the
 * number that was read. Otherwise everything would have to be typed again. [reason] stands in the form itself,
 * because a snackbar lies below the dialog.
 */
public data class Returned<out T>(val entry: T, val reason: String? = null)
