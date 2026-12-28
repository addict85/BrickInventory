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
public class AlertPrefs @Inject constructor(private val dataStore: DataStore<Preferences>) : AlertStore {
    public companion object {
        /**
         * Per device: with phone and tablet one usually wants the notification on only one. Default off —
         * unrequested notifications would be a surprise, and from Android 13 it needs the permission anyway.
         */
        public val ALERT_MESSAGES: Preferences.Key<Boolean> = booleanPreferencesKey("alarm_meldungen")

        /**
         * The server's ISO time of the last successful fetch, not the phone's clock, whose deviation would
         * decide about duplicate or missing notifications (see AlertFetch). Text, so no time zone is lost.
         */
        public val ALERT_MARK: Preferences.Key<String> = stringPreferencesKey("alarm_marke")
    }

    override val alertMessagesEnabled: Flow<Boolean> = dataStore.data.map { it[ALERT_MESSAGES] ?: false }

    /** null = never fetched: the very first pass only marks, otherwise everything old would come at once. */
    override val alertMark: Flow<String?> = dataStore.data.map { it[ALERT_MARK] }

    /** Blank is not written: it would erase the distinction „never fetched“. */
    override suspend fun setAlertMark(mark: String) {
        if (mark.isBlank()) return
        dataStore.edit { it[ALERT_MARK] = mark }
    }

    public suspend fun setAlertMessages(on: Boolean) {
        dataStore.edit { it[ALERT_MESSAGES] = on }
    }
}
