package ch.brickinventoryapp.dataremote.token

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow

/**
 * Whom the local store belongs to: server and session. On the device the TokenStore;
 * the interface keeps the store checkable without DataStore.
 */
public fun interface CacheOwner {
    /** Null as long as no server or no token is stored. */
    public suspend fun cacheArea(): String?

    /**
     * Server and account, without the token: it changes with the swap (rotation), and
     * the Room store including outbox must survive that. Null like [cacheArea].
     */
    public suspend fun accountArea(): String? = cacheArea()

    /** [accountArea] as a flow, for whoever observes it; asked once without an own mirror. */
    public fun accountAreaFlow(): Flow<String?> = flow { emit(accountArea()) }
}
