package ch.brickinventoryapp.dataapi.account

import ch.brickinventoryapp.model.domain.ApiLimitsView
import ch.brickinventoryapp.model.domain.CacheMetricsView
import ch.brickinventoryapp.model.outcome.Outcome

/**
 * The server's cache of external answers and the quotas it spends on the external APIs
 * (admins only). Both decide how often the server asks Rebrickable, BrickLink and Brickset.
 */
interface ServerCacheRepository {
    suspend fun getCacheStats(): Outcome<CacheMetricsView>

    /** The cache duration in hours, as the server writes it. */
    suspend fun getCacheTtl(): Outcome<String>

    suspend fun setCacheTtl(hours: Int): Outcome<Unit>

    suspend fun clearCache(everything: Boolean = false): Outcome<Unit>

    suspend fun getApiLimits(): Outcome<ApiLimitsView>

    suspend fun setApiLimits(rb: Int, bl: Int, bs: Int): Outcome<Unit>
}
