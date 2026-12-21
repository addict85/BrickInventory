package ch.brickinventoryapp.dataremote.token

import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey

/**
 * The DataStore keys of the sign-in. Apart from TokenStore so the store reads as behaviour; its
 * companion delegates here, so `TokenStore.AUTH_TOKEN_ENC` keeps working for tests and migrations.
 * The stored names (`token_herkunft`, `angemeldet_am` …) stay: renaming them loses the sign-in.
 */
internal interface TokenPreferenceKeys {
    /** Plaintext of older versions: read until the start takes it over to [SERVER_URL_SECRET]. */
    val SERVER_URL: Preferences.Key<String>

    /** Earlier versions: under the pins' key, which also works locked. Like [SERVER_URL]. */
    val SERVER_URL_ENC: Preferences.Key<String>

    /** Under the key of the details, which only works unlocked (DetailVault.openDetail). */
    val SERVER_URL_SECRET: Preferences.Key<String>

    /**
     * The plaintext token of older versions. It never counts as a token but is only
     * removed: what lay in plaintext may have been copied (backup, file access).
     */
    val AUTH_TOKEN: Preferences.Key<String>

    /** The encrypted successor. */
    val AUTH_TOKEN_ENC: Preferences.Key<String>

    /** Plaintext of older versions, like [SERVER_URL]. */
    val TOKEN_ORIGIN: Preferences.Key<String>

    /** The server that issued the token (NetworkPolicy's origin); it goes only there. */
    val TOKEN_ORIGIN_SECRET: Preferences.Key<String>

    /** Plaintext of older versions: taken over once into [SIGNED_IN_SECRET] (loggedInAt). */
    val SIGNED_IN_AT: Preferences.Key<Long>

    /**
     * When the sign-in happened with password, passkey or QR, bound to the token and
     * under the details' key: a later date or one copied from another sign-in fails the check.
     */
    val SIGNED_IN_SECRET: Preferences.Key<String>

    /** Plaintext and earlier form, like [SERVER_URL] and [SERVER_URL_ENC]. */
    val USERNAME: Preferences.Key<String>
    val USERNAME_ENC: Preferences.Key<String>
    val USERNAME_SECRET: Preferences.Key<String>
}

/** The one instance; see [TokenPreferenceKeys]. */
internal object TokenKeys : TokenPreferenceKeys {
    override val SERVER_URL = stringPreferencesKey("server_url")
    override val SERVER_URL_ENC = stringPreferencesKey("server_url_enc")
    override val SERVER_URL_SECRET = stringPreferencesKey("server_url_geheim")
    override val AUTH_TOKEN = stringPreferencesKey("auth_token")
    override val AUTH_TOKEN_ENC = stringPreferencesKey("auth_token_enc")
    override val TOKEN_ORIGIN = stringPreferencesKey("token_herkunft")
    override val TOKEN_ORIGIN_SECRET = stringPreferencesKey("token_herkunft_geheim")
    override val SIGNED_IN_AT = longPreferencesKey("angemeldet_am")
    override val SIGNED_IN_SECRET = stringPreferencesKey("angemeldet_am_geheim")
    override val USERNAME = stringPreferencesKey("username")
    override val USERNAME_ENC = stringPreferencesKey("username_enc")
    override val USERNAME_SECRET = stringPreferencesKey("username_geheim")
}

/** The scheme in lowercase (HTTPs → https), as saveServerUrl stores it. */
internal fun lowercaseScheme(raw: String): String =
    if (raw.contains("://")) {
        val idx = raw.indexOf("://")
        raw.substring(0, idx).lowercase() + raw.substring(idx)
    } else {
        raw
    }
