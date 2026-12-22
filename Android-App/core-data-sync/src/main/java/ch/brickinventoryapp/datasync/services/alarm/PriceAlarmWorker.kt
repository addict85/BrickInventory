package ch.brickinventoryapp.datasync.services.alarm

import android.app.PendingIntent
import android.content.Context
import androidx.core.app.NotificationCompat
import androidx.hilt.work.HiltWorker
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import ch.brickinventoryapp.dataapi.alarm.PriceAlertRepository
import ch.brickinventoryapp.datasync.services.LegacyNames
import ch.brickinventoryapp.model.util.PRICE_ALERT_CHANNEL
import ch.brickinventoryapp.resources.R
import dagger.assisted.Assisted
import dagger.assisted.AssistedInject
import java.util.concurrent.TimeUnit

/**
 * Fetches every [INTERVAL_HOURS] hours whether a price alert has triggered, and reports it; opening the app asks at
 * once (ForegroundEffects). Fetching instead of push: push would mean Firebase and a third-party server for every
 * notification. Network, a battery that is not low, Doze and the JobScheduler's batching save battery.
 */
@HiltWorker
public class PriceAlarmWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    private val pickup: PriceAlertRepository,
) : CoroutineWorker(context, params) {

    // success=false means ONLY „the server was not reachable“. Everything else
    // — disabled, signed out, nothing new — is a successful
    // run that had nothing to do.
    override suspend fun doWork(): androidx.work.ListenableWorker.Result =
        // retry(): the server just isn't there right now. WorkManager tries again with
        // a growing interval, instead of waiting a full hour.
        if (pickup.pass()) {
            androidx.work.ListenableWorker.Result.success()
        } else {
            androidx.work.ListenableWorker.Result.retry()
        }

    public companion object {
        private const val NAME = LegacyNames.PRICE_ALERT_WORK
        internal const val CHANNEL = PRICE_ALERT_CHANNEL

        /** Prices move slowly; three hours leave a few runs a day without waking the phone every hour. */
        public const val INTERVAL_HOURS: Long = 3

        /**
         * Schedule or unschedule. UPDATE keeps the period's start, so opening the app often does not keep pushing
         * the next run back, and an install from before takes on the new interval and constraints. Never
         * throws: WorkManager can fail on its first access and once crashed the switch; the error is returned so a
         * switch left „on“ without notifications does not go unnoticed.
         */
        public fun schedule(context: Context, on: Boolean): Throwable? = runCatching {
            val wm = WorkManager.getInstance(context)
            if (!on) {
                wm.cancelUniqueWork(NAME)
                return@runCatching
            }
            val job = PeriodicWorkRequestBuilder<PriceAlarmWorker>(INTERVAL_HOURS, TimeUnit.HOURS)
                .setConstraints(
                    Constraints.Builder()
                        .setRequiredNetworkType(NetworkType.CONNECTED)
                        .setRequiresBatteryNotLow(true)
                        .build()
                )
                .build()
            wm.enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.UPDATE, job)
        }.exceptionOrNull()

        /**
         * On the locked screen only „Preisalarm“: set and price would reveal to anyone
         * who sees the phone what's in the shelf and what it's worth.
         */
        public fun message(context: Context, text: String, tap: PendingIntent?): android.app.Notification {
            val public = NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(context.getString(R.string.detail_alert))
                .setContentText(context.getString(R.string.alert_locked))
                .build()
            return NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(context.getString(R.string.detail_alert))
                .setContentText(text)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(public)
                .setGroup(CHANNEL)
                .setAutoCancel(true)
                .setContentIntent(tap)
                .build()
        }
    }
}
