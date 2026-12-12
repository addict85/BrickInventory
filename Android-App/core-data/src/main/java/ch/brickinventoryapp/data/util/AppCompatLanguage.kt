package ch.brickinventoryapp.data.util

import androidx.appcompat.app.AppCompatDelegate
import androidx.core.os.LocaleListCompat
import ch.brickinventoryapp.dataapi.language.AppLanguage
import ch.brickinventoryapp.resources.LocalizedLanguage
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Applies the saved language preference ("system" or a code such as "fr") via AppCompatDelegate.setApplicationLocales().
 * AppCompatDelegate saves the choice itself and recreates the activity; an own context wrapper would be
 * duplicate work.
 */
@Singleton
internal class AppCompatLanguage @Inject constructor() : AppLanguage, LocalizedLanguage {

    /** Called at app start (Application.onCreate) from the saved value. */
    override fun applyLanguage(languageCode: String) {
        val localeList = if (languageCode == "system") {
            LocaleListCompat.getEmptyLocaleList()
        } else {
            LocaleListCompat.forLanguageTags(languageCode)
        }
        // If the selection does not change, do not trigger an unnecessary recreation
        if (AppCompatDelegate.getApplicationLocales() != localeList) {
            AppCompatDelegate.setApplicationLocales(localeList)
        }
    }

    /**
     * Context in the chosen app language for services: setApplicationLocales() only localizes activities below Android 13.
     */
    // The bundle does not split languages (bundle.language), so every text is on board.
    @Suppress("AppBundleLocaleChanges")
    override fun localizedContext(base: android.content.Context): android.content.Context {
        if (android.os.Build.VERSION.SDK_INT >= 33) return base
        val locales = AppCompatDelegate.getApplicationLocales()
        if (locales.isEmpty) return base
        val config = android.content.res.Configuration(base.resources.configuration)
        config.setLocale(locales[0])
        return base.createConfigurationContext(config)
    }
}
