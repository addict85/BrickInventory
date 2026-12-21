package ch.brickinventoryapp.dataremote.device

import androidx.core.content.edit
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import ch.brickinventoryapp.dataremote.LegacyNames
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The app language of this device. Mirrored synchronously because Application.onCreate (below Android 13) sets
 * it before the first DataStore value could arrive.
 */
@Singleton
public class LanguagePrefs @Inject constructor(
    private val dataStore: DataStore<Preferences>,
    mirror: DeviceMirror,
) : LanguageStore {
    public companion object {
        public const val LANGUAGE_MIRROR: String = LegacyNames.LANGUAGE

        // "system" (follows the OS language), "en", "de", "fr" or "it"
        public val LANGUAGE: Preferences.Key<String> = stringPreferencesKey("language")
    }

    private val designMirror by mirror.prefs

    public val language: Flow<String> = dataStore.data.map { it[LANGUAGE] ?: "system" }

    public suspend fun saveLanguage(lang: String) {
        dataStore.edit { it[LANGUAGE] = lang }
        designMirror.edit { putString(LANGUAGE_MIRROR, lang) }
    }

    /** null = saved before the mirror existed; then [followUpLanguage] copies it over once. */
    override fun rememberedLanguage(): String? = designMirror.getString(LANGUAGE_MIRROR, null)

    override suspend fun followUpLanguage(): String {
        val lang = language.first()
        designMirror.edit { putString(LANGUAGE_MIRROR, lang) }
        return lang
    }
}
