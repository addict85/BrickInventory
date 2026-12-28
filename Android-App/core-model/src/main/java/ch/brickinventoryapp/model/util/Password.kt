package ch.brickinventoryapp.model.util

/** Is this password too short? [PASSWORD_MIN_CHARS] is generated from shared/password-rule.json, like the server's. */
public fun passwordTooShort(password: String): Boolean = password.length < PASSWORD_MIN_CHARS
