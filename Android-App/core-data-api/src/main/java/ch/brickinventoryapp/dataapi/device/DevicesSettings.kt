package ch.brickinventoryapp.dataapi.device

import kotlinx.coroutines.flow.Flow

/** The situations in which images may be warmed; each with its own permission. */
public enum class PrewarmNetwork { WIFI, MOBILE, ROAMING }

/**
 * Settings that concern only this device, not the account. A narrow
 * interface instead of the stores (PrewarmPrefs, AlarmPrefs) so that ViewModels can check them without Android
 * and areas know no DataStore keys.
 */
public interface DevicesSettings {
    public val alarmMessagesEnabled: Flow<Boolean>
    public suspend fun setAlarmMessages(on: Boolean)
    public fun warmUpAllowed(network: PrewarmNetwork): Flow<Boolean>
    public suspend fun warmUpSet(network: PrewarmNetwork, allowed: Boolean)
}

/** Schedules the periodic price alert on or off; reports a failure back instead of throwing. */
public interface AlarmPlanner {
    public suspend fun schedule(on: Boolean): Throwable?
}
