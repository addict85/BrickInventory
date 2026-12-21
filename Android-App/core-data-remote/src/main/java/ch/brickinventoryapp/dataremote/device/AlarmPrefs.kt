package ch.brickinventoryapp.dataremote.device

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

/** The price alert on this device: whether it notifies, and the mark of the last fetch. */
@Singleton
public class AlarmPrefs @Inject constructor(private val dataStore: DataStore<Preferences>) : AlarmStore {
    public companion object {
        /**
         * Per device: with phone and tablet one usually wants the notification on only one. Default off —
         * unrequested notifications would be a surprise, and from Android 13 it needs the permission anyway.
         */
        public val ALARM_MESSAGES: Preferences.Key<Boolean> = booleanPreferencesKey("alarm_meldungen")

        /**
         * The server's ISO time of the last successful fetch, not the phone's clock, whose deviation would
         * decide about duplicate or missing notifications (see AlarmFetch). Text, so no time zone is lost.
         */
        public val ALARM_BRAND: Preferences.Key<String> = stringPreferencesKey("alarm_marke")
    }

    override val alarmMessagesEnabled: Flow<Boolean> = dataStore.data.map { it[ALARM_MESSAGES] ?: false }

    /** null = never fetched: the very first pass only marks, otherwise everything old would come at once. */
    override val alarmBrand: Flow<String?> = dataStore.data.map { it[ALARM_BRAND] }

    /** Blank is not written: it would erase the distinction „never fetched“. */
    override suspend fun setAlarmBrand(brand: String) {
        if (brand.isBlank()) return
        dataStore.edit { it[ALARM_BRAND] = brand }
    }

    public suspend fun setAlarmMessages(on: Boolean) {
        dataStore.edit { it[ALARM_MESSAGES] = on }
    }
}
