package ch.brickinventoryapp.datasync

import android.content.Context
import android.os.Build
import androidx.hilt.work.HiltWorker
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.ListenableWorker.Result
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import ch.brickinventoryapp.model.util.DeviceLock
import ch.brickinventoryapp.offline.OutboxPlanner
import dagger.assisted.Assisted
import dagger.assisted.AssistedInject
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.first
import java.io.IOException
import java.util.concurrent.TimeUnit
import javax.inject.Inject

/**
 * Sends the outbox as soon as there is network. WorkManager takes over the network condition,
 * backoff and surviving a restart; the logic stands in [Reconcile].
 */
@HiltWorker
internal class OutboxWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    private val sync: Reconcile,
    private val lock: DeviceLock,
) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result = outboxResult(lock::locked) { sync.send(counted = runAttemptCount > 0) }

    companion object {
        /** Unique work name; German, as WorkManager has queued work under it on existing installs. */
        const val STORED_WORK_NAME = "ausgang-senden"

        /** First retry delay; doubled per run up to WorkManager's cap (OutboxRetryWindowTest sums it). */
        const val BACKOFF_SECONDS = 30L
    }
}

/**
 * Locked, the stock database may be closed and cannot open again (its key needs an unlocked device, see
 * LaterOpened.lock): that is a retry, not a failure that would end the send runs.
 */
internal suspend fun outboxResult(locked: () -> Boolean, send: suspend () -> ReconcileOutcome): Result = try {
    if (send().again(locked())) Result.retry() else Result.success()
} catch (e: IOException) {
    if (locked()) Result.retry() else throw e
}

/**
 * Schedules a send run. Behind a running one it is appended (APPEND_OR_REPLACE instead of KEEP): that run may have seen
 * the outbox empty already. One that waits, for the network or up to five hours of backoff, is replaced: appended, the
 * new run would wait behind it although the server is long back.
 */
internal class WorkManagerPlanner @Inject constructor(
    @param:ApplicationContext private val context: Context,
) : OutboxPlanner {
    override suspend fun scheduleWork(userChange: Boolean) {
        val job = outboxRequest(userChange, Build.VERSION.SDK_INT)
        val work = WorkManager.getInstance(context)
        val running = work.getWorkInfosForUniqueWorkFlow(OutboxWorker.STORED_WORK_NAME).first().any { it.state == WorkInfo.State.RUNNING }
        val policy = if (running) ExistingWorkPolicy.APPEND_OR_REPLACE else ExistingWorkPolicy.REPLACE
        work.enqueueUniqueWork(OutboxWorker.STORED_WORK_NAME, policy, job)
    }
}

/**
 * A user's change goes out expedited from Android 12 on, falling back to normal work once the quota is used up.
 * Not below: there WorkManager runs expedited work as a foreground service, which this app does not have
 * (no FOREGROUND_SERVICE, INVARIANTS.md “No foreground services”).
 */
internal fun outboxRequest(userChange: Boolean, sdk: Int): OneTimeWorkRequest =
    OneTimeWorkRequestBuilder<OutboxWorker>()
        .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
        .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, OutboxWorker.BACKOFF_SECONDS, TimeUnit.SECONDS)
        .apply { if (userChange && sdk >= Build.VERSION_CODES.S) setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST) }
        .build()
