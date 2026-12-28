package ch.brickinventoryapp.dataapi.account

import ch.brickinventoryapp.model.domain.ApiLimitsView
import ch.brickinventoryapp.model.domain.CacheMetricsView
import ch.brickinventoryapp.model.outcome.Outcome

/**
 * The server's cache of external answers and the quotas it spends on the external APIs
 * (admins only). Both decide how often the server asks Rebrickable, BrickLink and Brickset.
 */
public interface ServerCacheRepository {
    public suspend fun getCacheStats(): Outcome<CacheMetricsView>

    /** The cache duration in hours, as the server writes it. */
    public suspend fun getCacheTtl(): Outcome<String>

    public suspend fun setCacheTtl(hours: Int): Outcome<Unit>

    public suspend fun clearCache(everything: Boolean = false): Outcome<Unit>

    public suspend fun getApiLimits(): Outcome<ApiLimitsView>

    public suspend fun setApiLimits(rebrickable: Int, brickLink: Int, brickset: Int): Outcome<Unit>
}
