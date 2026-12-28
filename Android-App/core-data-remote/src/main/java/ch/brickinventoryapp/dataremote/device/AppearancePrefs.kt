package ch.brickinventoryapp.dataremote.device

import androidx.core.content.edit
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import ch.brickinventoryapp.dataapi.device.AppearanceStore
import ch.brickinventoryapp.dataapi.device.ChartPeriodStore
import ch.brickinventoryapp.dataremote.LegacyNames
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.appearance.brightnessApplies
import ch.brickinventoryapp.model.domain.CurrencyCode
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

/**
 * How the app looks on this device: design, brightness, system colors, hidden preview, currency and chart period.
 * What already decides the first frame lies in the synchronous [DeviceMirror] as well; the DataStore stays leading.
 * Language and widget values belong to [LanguagePrefs] and [WidgetPrefs]; [AppearanceStore] only passes them on.
 */
@Singleton
public class AppearancePrefs @Inject constructor(
    private val dataStore: DataStore<Preferences>,
    mirror: DeviceMirror,
    private val language: LanguagePrefs,
    private val widget: WidgetPrefs,
) : AppearanceStore, ChartPeriodStore {
    public companion object {
        public const val DARK_AFTER_SYSTEM: String = LegacyNames.DARK_AFTER_SYSTEM
        public const val BRIGHTNESS: String = LegacyNames.BRIGHTNESS
        public const val APP_THEME_MIRROR: String = "app_theme"
        public const val SYSTEM_COLORS: String = LegacyNames.SYSTEM_COLORS
        public const val PREVIEW_HIDE: String = LegacyNames.PREVIEW_HIDE
        private const val CHART_PERIOD = "chart_period"

        public val CURRENCY: Preferences.Key<String> = stringPreferencesKey("currency")

        /**
         * The most recently known design of the server. Remembered because /settings only comes after sign-in
         * and the sign-in and setup screens would otherwise appear in the default design and switch — stage
         * one as in `public/js/theme-boot.js`. Global, therefore it survives sign-out.
         */
        public val APP_THEME: Preferences.Key<String> = stringPreferencesKey("app_theme")
    }

    private val designMirror by mirror.prefs

    public val currency: Flow<CurrencyCode> =
        dataStore.data.map { p -> p[CURRENCY]?.let { CurrencyCode(it) } ?: CurrencyCode.DEFAULT }
    public val appTheme: Flow<Design> = dataStore.data.map { p -> Design.from(p[APP_THEME]) ?: Design.DEFAULT }

    public suspend fun saveCurrency(currency: CurrencyCode) {
        dataStore.edit { it[CURRENCY] = currency.code }
    }

    // Both stores in ONE place so that DataStore and mirror cannot drift apart.
    public suspend fun saveAppTheme(theme: Design) {
        dataStore.edit { it[APP_THEME] = theme.identifier }
        designMirror.edit { putString(APP_THEME_MIRROR, theme.identifier) }
    }

    /** Synchronous, for the very first frame; without an entry (new installation) the default applies. */
    override fun rememberedDesign(): Design =
        Design.from(designMirror.getString(APP_THEME_MIRROR, null)) ?: Design.DEFAULT

    /** Without a new choice the earlier „dark per system“ switch still applies. */
    override fun brightness(): String = brightnessApplies(
        designMirror.getString(BRIGHTNESS, null),
        if (designMirror.contains(DARK_AFTER_SYSTEM)) designMirror.getBoolean(DARK_AFTER_SYSTEM, true) else null,
    )
    override fun applyBrightness(choice: String) {
        designMirror.edit { putString(BRIGHTNESS, choice) }
    }

    /** Material You instead of the design's colors; effective from Android 12. */
    override fun systemColors(): Boolean = designMirror.getBoolean(SYSTEM_COLORS, false)
    override fun applySystemColors(on: Boolean) {
        designMirror.edit { putBoolean(SYSTEM_COLORS, on) }
    }

    /**
     * No thumbnail in the app overview, no screenshots. Default off: screenshots are wanted (store pictures,
     * sharing); secrets (login, vouchers, 2FA codes) stay protected regardless (PrivacyShield).
     */
    override fun hidePreview(): Boolean = designMirror.getBoolean(PREVIEW_HIDE, false)
    override fun applyPreviewHidden(on: Boolean) {
        designMirror.edit { putBoolean(PREVIEW_HIDE, on) }
    }

    override fun chartPeriod(): String? = designMirror.getString(CHART_PERIOD, null)
    override fun rememberChartPeriod(period: String) {
        designMirror.edit { putString(CHART_PERIOD, period) }
    }

    override fun showWidgetValues(): Boolean = widget.showWidgetValues()
    override fun showSetWidgetValues(on: Boolean): Unit = widget.showSetWidgetValues(on)
    override suspend fun saveLanguage(lang: String): Unit = language.saveLanguage(lang)
}
