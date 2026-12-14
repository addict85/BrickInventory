package ch.brickinventoryapp.data.device

import android.content.Context
import androidx.core.content.edit
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import ch.brickinventoryapp.dataapi.device.AppearanceStore
import ch.brickinventoryapp.dataapi.device.ChartPeriodStore
import ch.brickinventoryapp.dataapi.device.DevicesSettings
import ch.brickinventoryapp.dataapi.device.PrewarmNetwork
import ch.brickinventoryapp.dataapi.device.WidgetStatusStore
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.appearance.brightnessApplies
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.network.util.AppLog
import ch.brickinventoryapp.security.TrustCipher
import ch.brickinventoryapp.security.VaultFinding
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Settings of this device, not of the account: display, trust, pins, widget,
 * warming and alert. Separate from the TokenStore; what already determines the first
 * frame additionally lies in the synchronously readable mirror.
 */
@Singleton
public class DevicesStore @Inject constructor(
    @param:ApplicationContext private val context: Context,
    private val dataStore: DataStore<Preferences>,
    private val trustCipher: TrustCipher,
) : DevicesSettings,
    AppearanceStore,
    NetworkTrust,
    AlarmStore,
    RedemptionLog,
    LanguageStore,
    WidgetStatusStore,
    ChartPeriodStore {
    public companion object {
        /**
         * The synchronously readable mirror of the design — its own file so that it
         * touches nothing else. Why it exists stands at
         * rememberedDesign() further below.
         */
        public const val DESIGN_MIRROR_FILE: String = "design_spiegel"
        public const val DARK_AFTER_SYSTEM: String = "dunkel_nach_system"
        public const val BRIGHTNESS: String = "helligkeit"
        public const val APP_THEME_MIRROR: String = "app_theme"
        public const val LANGUAGE_MIRROR: String = "sprache"
        private const val CHART_PERIOD = "chart_period"

        /** Plaintext of older versions; read only for the one-time takeover. */
        public const val USER_CA: String = "nutzer_ca"
        public const val USER_CA_SECRET: String = "nutzer_ca_geheim"

        /** Set as soon as the default „user CAs off“ has been applied once. */
        public const val USER_CA_FROM_APPLIED: String = "nutzer_ca_aus_angewandt"

        /** Plaintext of older versions, like [USER_CA]; at the same time the binding of the ciphertext. */
        public const val PIN_PREFIX: String = "pin:"

        /** Older versions: host and port in the name. Read only until the takeover ([PIN_NAME_PREFIX]). */
        public const val PIN_SECRET_PREFIX: String = "pin_geheim:"

        /** The name from TrustCipher.name(): whoever reads the file does not learn the server. */
        public const val PIN_NAME_PREFIX: String = "pin_n:"

        /** Set after the takeover: plaintext that appears afterwards is only deleted. */
        public const val TRUST_ADOPTED: String = "vertrauen_uebernommen"
        private const val INFO = "angabe:"
        public const val SYSTEM_COLORS: String = "systemfarben"
        public const val PREVIEW_HIDE: String = "vorschau_verbergen"

        /** Plaintext of older versions; read and taken over on the next write. */
        public const val REDEMPTION_FAILED: String = "entwertung_gescheitert"
        public const val REDEMPTION_FAILED_SECRET: String = "entwertung_gescheitert_geheim"
        public const val WIDGET_VALUES: String = "widget_werte"
        public const val WIDGET_STATUS: String = "widget_stand"

        /**
         * On which networks may the thumbnail warming fetch? On the device, not with the account: on a phone
         * with a tight plan one wants it differently than on a tablet. The three switches are independent,
         * one per situation; a hidden coupling would look like a broken switch.
         */
        public val WARM_UP_WIFI: Preferences.Key<Boolean>    = booleanPreferencesKey("vorwaermen_wlan")
        public val WARM_UP_MOBILE: Preferences.Key<Boolean>   = booleanPreferencesKey("vorwaermen_mobil")
        public val WARM_UP_ROAMING: Preferences.Key<Boolean> = booleanPreferencesKey("vorwaermen_roaming")

        public val CURRENCY: Preferences.Key<String>     = stringPreferencesKey("currency")

        // "system" (follows the OS language), "en", "de", "fr" or "it"
        public val LANGUAGE: Preferences.Key<String>     = stringPreferencesKey("language")

        /**
         * The most recently known design of the server. Remembered because /settings only comes after sign-in
         * and the sign-in and setup screens would otherwise appear in the default design and switch — stage
         * one as in `public/js/theme-boot.js`. Global, therefore it survives sign-out.
         */
        public val APP_THEME: Preferences.Key<String>    = stringPreferencesKey("app_theme")

        /**
         * Should triggered price alerts appear as notifications? Per device: with phone and tablet one
         * usually wants the notification on only one. Default off — unrequested notifications would be a
         * surprise, and from Android 13 it needs the permission anyway.
         */
        public val ALARM_MESSAGES: Preferences.Key<Boolean> = booleanPreferencesKey("alarm_meldungen")

        /**
         * The point in time of the last successful fetch, as ISO text from the server — not the phone's
         * clock, whose deviation would decide about duplicate or missing notifications (see AlarmFetch).
         * Text, because it is only passed on and a conversion would lose the time zone.
         */
        public val ALARM_BRAND: Preferences.Key<String> = stringPreferencesKey("alarm_marke")
    }

    public val currency:  Flow<CurrencyCode> = dataStore.data.map { p -> p[CURRENCY]?.let { CurrencyCode(it) } ?: CurrencyCode.DEFAULT }
    public val language:  Flow<String> = dataStore.data.map { it[LANGUAGE]   ?: "system" }

    // Default: only Wi-Fi. Reasoning at the keys above. `?: true` or
    // `?: false` is the whole default here — a value never set is
    // simply not present in DataStore.
    public val warmUpWifi:    Flow<Boolean> = dataStore.data.map { it[WARM_UP_WIFI]    ?: true }
    public val warmUpMobile:   Flow<Boolean> = dataStore.data.map { it[WARM_UP_MOBILE]   ?: false }
    public val warmUpRoaming: Flow<Boolean> = dataStore.data.map { it[WARM_UP_ROAMING] ?: false }
    public val appTheme:  Flow<Design> = dataStore.data.map { p -> Design.from(p[APP_THEME]) ?: Design.DEFAULT }

    // Default off; the reason stands at the key above.
    override val alarmMessagesEnabled: Flow<Boolean> = dataStore.data.map { it[ALARM_MESSAGES] ?: false }

    /**
     * null = never fetched: on the very first pass AlarmFetch only marks
     * and reports nothing. An empty text would bring everything old at once.
     */
    override val alarmBrand: Flow<String?> = dataStore.data.map { it[ALARM_BRAND] }

    // Synchronously readable mirror of the design (SharedPreferences): setContent() runs
    // before the first DataStore value, and the first frame would otherwise arise in the
    // default design. The DataStore stays leading.
    private val mirror = lazy { context.getSharedPreferences(DESIGN_MIRROR_FILE, Context.MODE_PRIVATE) }
    private val designMirror by mirror

    /** Pins and user CAs, in the same mirror. */
    internal val trust = DeviceTrust(mirror, trustCipher)

    /** Once before the first connection setup (TokenStore waits for it). */
    public fun prepareBefore() {
        trust.prepare()
        designMirror.edit { PlaintextRemainder.MIRROR.forEach { remove(it) } }
    }

    override fun onUserCaSwitch(listener: () -> Unit): Unit = trust.onUserCaSwitch(listener)
    override fun userCaAllowed(): Boolean = trust.userCaAllowed()
    override fun setUserCa(on: Boolean): Unit = trust.setUserCa(on)
    override fun pin(key: String): String? = trust.pin(key)
    override fun rememberPin(key: String, fingerprint: String): Unit = trust.rememberPin(key, fingerprint)
    override fun fromCode(key: String): Boolean = trust.fromCode(key)
    override fun codeLeaf(key: String): String? = trust.codeLeaf(key)

    public suspend fun saveCurrency(cur: CurrencyCode) {
        dataStore.edit { it[CURRENCY] = cur.code }
    }

    /**
     * Set one of the three network permissions — one function with the key as
     * argument instead of three almost identical ones that could drift apart.
     */
    public suspend fun saveWarmUpNetwork(key: Preferences.Key<Boolean>, allowed: Boolean) {
        dataStore.edit { it[key] = allowed }
    }

    /**
     * Advance the mark. Empty values are not written, otherwise the
     * distinction „never fetched“ would be lost.
     */
    override suspend fun setAlarmBrand(brand: String) {
        if (brand.isBlank()) return
        dataStore.edit { it[ALARM_BRAND] = brand }
    }

    override suspend fun setAlarmMessages(on: Boolean) {
        dataStore.edit { it[ALARM_MESSAGES] = on }
    }

    override fun warmUpAllowed(network: PrewarmNetwork): Flow<Boolean> = when (network) {
        PrewarmNetwork.WIFI -> warmUpWifi
        PrewarmNetwork.MOBILE -> warmUpMobile
        PrewarmNetwork.ROAMING -> warmUpRoaming
    }

    override suspend fun warmUpSet(network: PrewarmNetwork, allowed: Boolean): Unit = saveWarmUpNetwork(
        when (network) {
            PrewarmNetwork.WIFI -> WARM_UP_WIFI
            PrewarmNetwork.MOBILE -> WARM_UP_MOBILE
            PrewarmNetwork.ROAMING -> WARM_UP_ROAMING
        },
        allowed,
    )

    override suspend fun saveLanguage(lang: String) {
        dataStore.edit { it[LANGUAGE] = lang }
        designMirror.edit { putString(LANGUAGE_MIRROR, lang) }
    }

    /**
     * The language synchronously for Application.onCreate (below Android 13), without
     * blocking the DataStore. null = saved before the mirror; then
     * [followUpLanguage] reads it once afterwards.
     */
    override fun rememberedLanguage(): String? = designMirror.getString(LANGUAGE_MIRROR, null)

    override fun chartPeriod(): String? = designMirror.getString(CHART_PERIOD, null)

    override fun rememberChartPeriod(period: String) {
        designMirror.edit { putString(CHART_PERIOD, period) }
    }

    override suspend fun followUpLanguage(): String {
        val lang = language.first()
        designMirror.edit { putString(LANGUAGE_MIRROR, lang) }
        return lang
    }
    public suspend fun saveAppTheme(theme: Design) {
        dataStore.edit { it[APP_THEME] = theme.identifier }
        // And into the synchronously readable mirror, see rememberedDesign(). Both in
        // ONE place so that the two stores cannot drift apart.
        designMirror.edit { putString(APP_THEME_MIRROR, theme.identifier) }
    }

    /**
     * The most recently known design — synchronous, for the very first frame. Without
     * an entry (new installation) the default applies.
     */
    override fun rememberedDesign(): Design =
        Design.from(designMirror.getString(APP_THEME_MIRROR, null)) ?: Design.DEFAULT

    /**
     * System, light or dark — per device. In the mirror because, like the design, it already
     * determines the first frame; without a new choice the earlier „dark per system“ applies.
     */
    override fun brightness(): String = brightnessApplies(
        designMirror.getString(BRIGHTNESS, null),
        if (designMirror.contains(DARK_AFTER_SYSTEM)) designMirror.getBoolean(DARK_AFTER_SYSTEM, true) else null
    )
    override fun applyBrightness(choice: String) {
        designMirror.edit { putString(BRIGHTNESS, choice) }
    }

    /**
     * Address, name and origin of the TokenStore and sign-out jobs: under the key that
     * only works unlocked and survives sign-out. null or LockedState means „not
     * now“; never a fallback to plaintext or to the pins' key.
     */
    internal fun encryptDetail(value: String, name: String): String? = trustCipher.encryptDetail(value, name)
    internal fun openDetail(secret: String, name: String): VaultFinding = trustCipher.openDetail(secret, name)

    /** Only for the takeover: this is how address and name lay in earlier versions (under the pins' key). */
    internal fun decryptOldDetail(secret: String, name: String): String? = trustCipher.decrypt(secret, INFO + name)

    /**
     * Show money values in the home screen widget? Per device, default off: the widget
     * is readable without unlocking for anyone who sees the phone.
     */
    override fun showWidgetValues(): Boolean = designMirror.getBoolean(WIDGET_VALUES, false)
    override fun showSetWidgetValues(on: Boolean) {
        designMirror.edit { putBoolean(WIDGET_VALUES, on) }
    }

    // Under the key of the details: locked nobody reads the numbers from the file. The widget
    // then shows „empty“ and redraws after unlocking (BrickInventoryApp). A state under
    // the former key counts as empty; the next fetch replaces it.
    override fun widgetStatus(): String? =
        designMirror.getString(WIDGET_STATUS, null)?.let { (openDetail(it, WIDGET_STATUS) as? VaultFinding.Readable)?.plaintext }

    override fun setWidgetStatus(text: String) {
        val secret = encryptDetail(text, WIDGET_STATUS) ?: return
        designMirror.edit { putString(WIDGET_STATUS, secret) }
    }

    override fun emptyWidgetStatus() {
        designMirror.edit { remove(WIDGET_STATUS) }
    }

    /** Material You instead of the design's colors; per device, effective from Android 12. */
    override fun systemColors(): Boolean = designMirror.getBoolean(SYSTEM_COLORS, false)
    override fun applySystemColors(on: Boolean) {
        designMirror.edit { putBoolean(SYSTEM_COLORS, on) }
    }

    /**
     * No thumbnail in the app overview, no screenshots; per device. Default off: screenshots
     * of the app are wanted (store pictures, sharing); whoever wants the overview hidden turns
     * it on. Secrets (login, vouchers, 2FA codes) stay protected regardless (PrivacyShield).
     */
    override fun hidePreview(): Boolean = designMirror.getBoolean(PREVIEW_HIDE, false)
    override fun applyPreviewHidden(on: Boolean) {
        designMirror.edit { putBoolean(PREVIEW_HIDE, on) }
    }

    /**
     * Servers where a deferred sign-out finally failed: the worker's notification may be off, so the app says it once
     * more on the next start. Encrypted like the details; locked, the entry is lost (the notification remains).
     */
    override fun rememberFailedRedemption(server: String) {
        val all = (failedRedemptions() + server).joinToString("\n")
        val secret = encryptDetail(all, REDEMPTION_FAILED_SECRET)
            ?: return AppLog.warning("Logout", "Failed revocation not recorded while the device is locked")
        designMirror.edit {
            putString(REDEMPTION_FAILED_SECRET, secret)
            remove(REDEMPTION_FAILED)
        }
    }
    public fun failedRedemptions(): Set<String> {
        val old = designMirror.getStringSet(REDEMPTION_FAILED, null).orEmpty()
        val newValue = designMirror.getString(REDEMPTION_FAILED_SECRET, null)
            ?.let { (openDetail(it, REDEMPTION_FAILED_SECRET) as? VaultFinding.Readable)?.plaintext }
            ?.split('\n')?.filter { it.isNotBlank() }.orEmpty()
        return old + newValue
    }
    public fun acknowledgeFailedRedemptions() {
        designMirror.edit {
            remove(REDEMPTION_FAILED)
            remove(REDEMPTION_FAILED_SECRET)
        }
    }
}
