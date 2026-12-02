package ch.brickinventoryapp.state.ui

import ch.brickinventoryapp.model.address.AddressRules

/** Where the app starts after launch. */
public enum class StartTarget { SETUP, LOGIN, COLLECTION }

/**
 * A stored http address leads into setup, even with a token: that's where
 * it says how to proceed to https. Without this detour, the user would only see
 * network errors, because the guard rejects every request there.
 */
public fun startTarget(
    serverUrl: String,
    loggedIn: Boolean,
    rules: AddressRules,
    development: Boolean = rules.development,
): StartTarget = when {
    serverUrl.isBlank() || rules.plaintextLegacyStock(serverUrl, development) -> StartTarget.SETUP
    !loggedIn -> StartTarget.LOGIN
    else -> StartTarget.COLLECTION
}
