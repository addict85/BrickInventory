package ch.brickinventoryapp.services.service

import android.content.Context
import androidx.core.app.NotificationManagerCompat
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import ch.brickinventoryapp.data.service.PartListsProvider
import ch.brickinventoryapp.data.util.PART_LIST_DEADLINE_MS
import ch.brickinventoryapp.data.util.cleanOldPartListOn
import ch.brickinventoryapp.data.util.hasPartList
import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.services.LegacyNames
import java.util.concurrent.TimeUnit

/**
 * Deletes the exported parts list after [PART_LIST_DEADLINE_MS]: even encrypted,
 * the inventory should only sit on the device as long as someone wants to open it.
 * The „done, tap to open“ notification disappears with it, since it would otherwise point nowhere.
 */
internal class PartListsCleaner(context: Context, params: WorkerParameters) : Worker(context, params) {
    // WorkManager builds this worker by reflection, so the clock cannot come in through the constructor.
    private val clock: Clock = Clock.System

    override fun doWork(): Result {
        val deleted = cleanOldPartListOn(applicationContext.filesDir, clock.now())
        if (deleted) NotificationManagerCompat.from(applicationContext).cancel(AndroidPdfNotifier.DONE_ID)
        // The start may have deleted it first; either way no app needs the grant once no list remains.
        if (!hasPartList(applicationContext.filesDir)) PartListsProvider.revokeGrants(applicationContext)
        return Result.success()
    }

    companion object {
        private const val NAME = LegacyNames.PART_LIST_CLEANUP_WORK

        /** REPLACE: the deadline runs from the most recent parts list. */
        fun scheduleWork(context: Context) {
            val job = OneTimeWorkRequestBuilder<PartListsCleaner>()
                .setInitialDelay(PART_LIST_DEADLINE_MS, TimeUnit.MILLISECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(NAME, ExistingWorkPolicy.REPLACE, job)
        }
    }
}
