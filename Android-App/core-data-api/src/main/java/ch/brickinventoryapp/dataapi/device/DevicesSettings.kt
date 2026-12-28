package ch.brickinventoryapp.dataapi.device

import kotlinx.coroutines.flow.Flow

/** The situations in which images may be warmed; each with its own permission. */
public enum class PrewarmNetwork { WIFI, MOBILE, ROAMING }

/**
 * Settings that concern only this device, not the account. A narrow
 * interface instead of the stores (PrewarmPrefs, AlertPrefs) so that ViewModels can check them without Android
 * and areas know no DataStore keys.
 */
public interface DevicesSettings {
    public val alertMessagesEnabled: Flow<Boolean>
    public suspend fun setAlertMessages(on: Boolean)
    public fun warmUpAllowed(network: PrewarmNetwork): Flow<Boolean>
    public suspend fun warmUpSet(network: PrewarmNetwork, allowed: Boolean)
}

/** Schedules the periodic price alert on or off; reports a failure back instead of throwing. */
public interface AlertPlanner {
    public suspend fun schedule(on: Boolean): Throwable?
}
