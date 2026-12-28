package ch.brickinventoryapp.data.session

import ch.brickinventoryapp.dataapi.session.LoginStore
import ch.brickinventoryapp.dataapi.session.SessionStore
import ch.brickinventoryapp.dataremote.device.AppearancePrefs
import ch.brickinventoryapp.dataremote.device.DeviceTrust
import ch.brickinventoryapp.dataremote.device.FailedRedemptionLog
import ch.brickinventoryapp.dataremote.device.LanguagePrefs
import ch.brickinventoryapp.dataremote.token.TokenStore
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.CurrencyCode
import kotlinx.coroutines.flow.Flow
import javax.inject.Inject

/**
 * Sign-in and session need token and device together: address and token from the
 * [TokenStore], design, currency, language and pins from the device stores. They
 * stay separate; only these interfaces see them together.
 */
internal class AccountStore @Inject constructor(
    private val token: TokenStore,
    private val appearance: AppearancePrefs,
    private val languages: LanguagePrefs,
    private val trust: DeviceTrust,
    private val failures: FailedRedemptionLog,
) : SessionStore, LoginStore {
    override val serverUrl: Flow<String> get() = token.serverUrl
    override val authToken: Flow<String> get() = token.authToken
    override val appTheme: Flow<Design> get() = appearance.appTheme
    override val currency: Flow<CurrencyCode> get() = appearance.currency
    override val language: Flow<String> get() = languages.language
    override suspend fun serverUrlNow(): String = token.serverUrlNow()
    override suspend fun tokenNow(): String = token.tokenNow()
    override suspend fun loginExpired(now: Long): Boolean = token.loginExpired(now)
    override suspend fun loginExpiresSoon(now: Long): Boolean = token.loginExpiresSoon(now)
    override suspend fun saveAppTheme(theme: Design) = appearance.saveAppTheme(theme)
    override suspend fun saveCurrency(currency: CurrencyCode) = appearance.saveCurrency(currency)
    override fun failedRedemptions(): Set<String> = failures.failedRedemptions()
    override fun acknowledgeFailedRedemptions() = failures.acknowledgeFailedRedemptions()

    override suspend fun saveServerUrl(url: String) = token.saveServerUrl(url)
    override suspend fun saveAuthToken(token: String) = this.token.saveAuthToken(token)
    override suspend fun saveUsername(name: String) = token.saveUsername(name)
    override fun rememberPin(key: String, fingerprint: String) = trust.rememberPin(key, fingerprint)
    override fun rememberedPin(key: String): String? = trust.rememberedPin(key)
    override fun holdBefore(key: String, fingerprint: String) = trust.holdBefore(key, fingerprint)
    override fun holdLeafBefore(key: String, leaf: String) = trust.holdLeafBefore(key, leaf)
    override fun forgetRetained(key: String) = trust.forgetRetained(key)
    override fun pairingTarget(url: String?) = token.pairingTarget(url)
}
