package ch.brickinventoryapp.dataapi.session

import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.time.Clock
import kotlinx.coroutines.flow.Flow

/**
 * What the AppViewModel needs from the store: address, token and the values of the
 * account that it mirrors. On the device the AccountStore; the interface
 * lets the AppViewModel run without DataStore and Context.
 */
public interface SessionStore {
    public val serverUrl: Flow<String>
    public val authToken: Flow<String>
    public val appTheme: Flow<Design>
    public val currency: Flow<CurrencyCode>
    public val language: Flow<String>
    public suspend fun serverUrlNow(): String
    public suspend fun tokenNow(): String

    /** Older than the server lets a sign-in apply: then sign out instead of loading. */
    public suspend fun loginExpired(now: Long = Clock.System.now()): Boolean

    /** The end is near (last week): ask for a new sign-in before requests start failing. */
    public suspend fun loginExpiresSoon(now: Long = Clock.System.now()): Boolean = false
    public suspend fun saveAppTheme(theme: Design)
    public suspend fun saveCurrency(currency: CurrencyCode)

    /** Servers at which a deferred sign-out finally failed. */
    public fun failedRedemptions(): Set<String>
    public fun acknowledgeFailedRedemptions()
}
