package ch.brickinventoryapp.uistate

/**
 * What the user can do about an error: every failure kind names one, so no error screen is a dead end.
 * A network or server problem passes with another attempt, a refused session only with a new sign-in,
 * a wrong server address only in the settings.
 */
public enum class ErrorAction { RETRY, LOGIN, SETTINGS }
