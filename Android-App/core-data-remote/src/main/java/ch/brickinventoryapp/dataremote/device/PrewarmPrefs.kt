package ch.brickinventoryapp.dataremote.device

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import ch.brickinventoryapp.dataapi.device.DevicesSettings
import ch.brickinventoryapp.dataapi.device.PrewarmNetwork
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

/**
 * On which networks the thumbnail warming may fetch. On the device, not with the account: on a phone with a
 * tight plan one wants it differently than on a tablet. The settings screen's alarm switch is passed on to
 * [AlarmPrefs], which owns it.
 */
@Singleton
public class PrewarmPrefs @Inject constructor(
    private val dataStore: DataStore<Preferences>,
    private val alarm: AlarmPrefs,
) : DevicesSettings {
    public companion object {
        // Independent, one per situation: a hidden coupling would look like a broken switch.
        public val WARM_UP_WIFI: Preferences.Key<Boolean> = booleanPreferencesKey("vorwaermen_wlan")
        public val WARM_UP_MOBILE: Preferences.Key<Boolean> = booleanPreferencesKey("vorwaermen_mobil")
        public val WARM_UP_ROAMING: Preferences.Key<Boolean> = booleanPreferencesKey("vorwaermen_roaming")
    }

    override val alarmMessagesEnabled: Flow<Boolean> get() = alarm.alarmMessagesEnabled
    override suspend fun setAlarmMessages(on: Boolean): Unit = alarm.setAlarmMessages(on)

    // Default: only Wi-Fi. A value never set is simply absent from the DataStore.
    override fun warmUpAllowed(network: PrewarmNetwork): Flow<Boolean> {
        val key = key(network)
        val default = network == PrewarmNetwork.WIFI
        return dataStore.data.map { it[key] ?: default }
    }

    override suspend fun warmUpSet(network: PrewarmNetwork, allowed: Boolean) {
        dataStore.edit { it[key(network)] = allowed }
    }

    private fun key(network: PrewarmNetwork): Preferences.Key<Boolean> = when (network) {
        PrewarmNetwork.WIFI -> WARM_UP_WIFI
        PrewarmNetwork.MOBILE -> WARM_UP_MOBILE
        PrewarmNetwork.ROAMING -> WARM_UP_ROAMING
    }
}
