package ch.brickinventoryapp.dataremote.device

import androidx.datastore.preferences.core.MutablePreferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey

/**
 * Removes what the abolished cleartext permission and the old on-disk scope filters left, so no later version
 * could evaluate an old release again and no account names stay in plaintext.
 */
internal object PlaintextRemainder {
    /** In the DataStore: released hosts, known networks, the takeover mark. */
    private val DATASTORE = listOf(
        stringSetPreferencesKey("klartext_hosts"),
        stringSetPreferencesKey("klartext_netze"),
        booleanPreferencesKey("klartext_alt_uebernommen"),
    )

    /** In the mirror (SharedPreferences): the expert switch and its takeover mark. */
    val MIRROR = listOf("klartext_experte", "klartext_experte_uebernommen")

    /** The names begin with the view (ScopeFilter.View.key); the values were always text. */
    private val FILTER = listOf("scope_", "lager_")

    fun remove(prefs: MutablePreferences) {
        DATASTORE.forEach { prefs.remove(it) }
        prefs.asMap().keys.map { it.name }.filter { n -> FILTER.any(n::startsWith) }
            .forEach { prefs.remove(stringPreferencesKey(it)) }
    }
}
