package ch.brickinventoryapp.data.local

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.hilt.work.HiltWorker
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import ch.brickinventoryapp.data.device.DetailVault
import ch.brickinventoryapp.data.device.RedemptionLog
import ch.brickinventoryapp.data.device.onlyUnlocked
import ch.brickinventoryapp.data.di.Scopes
import ch.brickinventoryapp.data.redemption.JobState
import ch.brickinventoryapp.data.redemption.JobStore
import ch.brickinventoryapp.data.redemption.Redeemer
import ch.brickinventoryapp.data.redemption.RedemptionJob
import ch.brickinventoryapp.data.redemption.RedemptionPlanner
import ch.brickinventoryapp.data.redemption.RedemptionStep
import ch.brickinventoryapp.data.redemption.redemptionStep
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.util.DeviceLock
import ch.brickinventoryapp.network.util.AppLog
import ch.brickinventoryapp.network.util.NetworkPolicy
import ch.brickinventoryapp.resources.LocalizedLanguage
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.security.TokenEncryption
import dagger.assisted.Assisted
import dagger.assisted.AssistedInject
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit
import javax.inject.Inject

/**
 * Invalidates a token whose sign-out at the server did not succeed right away. WorkManager
 * keeps the job across restarts and waits for network; the decisions stand in
 * data/redemption/Redemption.kt.
 */
// WorkManager adds context and params; the rest is what one revocation needs, and a split would hand the
// token key to a second class that has no business with it.
@Suppress("LongParameterList")
@HiltWorker
internal class RedemptionWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    private val redeemer: Redeemer,
    private val vault: TokenEncryption,
    private val areas: Scopes,
    private val lock: DeviceLock,
    /** Reads the job (JobStore). */
    private val details: DetailVault,
    private val failures: RedemptionLog,
    private val appLanguage: LocalizedLanguage,
) : CoroutineWorker(context, params) {

    /** New ones only encrypted ([JOB]); a job of an older version still carries fields. */
    private fun situation(): JobState? {
        inputData.getString(JOB)?.let { return details.jobStore().read(it) }
        val server = inputData.getString(SERVER) ?: return null
        val secret = inputData.getString(TOKEN) ?: return null
        // Jobs of older versions without origin were meant for the registered server.
        val origin = inputData.getString(ORIGIN) ?: NetworkPolicy.origin(server)
        return JobState.Present(RedemptionJob(server, secret, inputData.getString(PIN), origin))
    }

    override suspend fun doWork(): Result {
        val job = when (val l = withContext(areas.io) { situation() }) {
            null -> return Result.success()
            is JobState.Present -> l.job
            JobState.LockedState -> return Result.retry()
            JobState.Unreadable -> {
                // Without an address one cannot say either which access still applies.
                AppLog.warning("Logout", "Logout job unreadable, dropped")
                return Result.failure()
            }
        }
        val server = job.serverUrl
        val step = withContext(areas.io) {
            redemptionStep(vault.open(job.tokenSecret), runAttemptCount, lock.locked()) {
                redeemer.redeem(server, it, job.pin, job.origin)
            }
        }
        return when (step) {
            RedemptionStep.DONE -> Result.success()
            RedemptionStep.AGAIN -> Result.retry()
            RedemptionStep.GIVEN_UP -> {
                AppLog.warning("Logout", "Token not revoked on the server, job dropped")
                // Giving up silently would mean: the token keeps applying at the server, and nobody knows.
                failures.rememberFailedRedemption(server)
                showMessage(applicationContext, server, appLanguage)
                Result.failure()
            }
        }
    }

    companion object {
        /** The whole job as a ciphertext (JobStore). */
        const val JOB = "auftrag_geheim"

        /** Fields of older versions: only read any more. */
        const val SERVER = "server"
        const val TOKEN = "token_geheim"
        const val PIN = "pin"
        const val ORIGIN = "herkunft"
        private const val CHANNEL = "abmeldung"

        /** The hint to sign out users in the web app under „Angemeldete Geräte“. */
        fun showMessage(context: Context, server: String, appLanguage: LocalizedLanguage) {
            // From Android 13 a runtime permission; without it the hint stays for the next start (AppViewModel).
            if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(
                    context, Manifest.permission.POST_NOTIFICATIONS
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                return
            }
            val texts = appLanguage.localizedContext(context)
            val mgr = context.getSystemService(NotificationManager::class.java) ?: return
            mgr.createNotificationChannel(
                NotificationChannel(
                    CHANNEL,
                    texts.getString(R.string.logout_channel),
                    NotificationManager.IMPORTANCE_DEFAULT
                )
            )
            val address = NetworkPolicy.view(server)?.address ?: server
            NotificationManagerCompat.from(context).notify(CHANNEL, address.hashCode(), message(texts, address))
        }

        /** The server's address only when unlocked; locked only the title stands there. */
        internal fun message(texts: Context, address: String): Notification {
            val title = texts.getString(R.string.logout_failed_title)
            val text = texts.getString(R.string.logout_failed_text, address)
            return NotificationCompat.Builder(texts, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_dialog_alert)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                .onlyUnlocked(texts, CHANNEL, title, android.R.drawable.ic_dialog_alert)
                .setAutoCancel(true)
                .build()
        }
    }
}

/** The job under the details' key, the same for scheduler and worker. */
internal fun DetailVault.jobStore() = JobStore(this::encryptDetail, this::openDetail)

/** Whether a sign-out job still waits; it holds a token ciphertext under the token key. */
internal fun interface PendingRedemptions {
    suspend fun pending(): Boolean
}

/** One job per sign-out; without network it waits, failed it comes back with backoff. */
internal class WorkManagerRedemption @Inject constructor(
    @param:ApplicationContext private val context: Context,
    private val vault: DetailVault,
    private val failures: RedemptionLog,
    private val appLanguage: LocalizedLanguage,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
) : RedemptionPlanner, PendingRedemptions {
    // WorkManager tags every request with its worker class, jobs of older versions included.
    override suspend fun pending(): Boolean = withContext(io) {
        WorkManager.getInstance(context).getWorkInfosByTag(RedemptionWorker::class.java.name).get()
            .any { !it.state.isFinished }
    }

    override fun scheduleWork(job: RedemptionJob) {
        // Locked no ciphertext arises; then the user learns of it at the next start,
        // instead of the address lying readably in the queue.
        val secret = vault.jobStore().put(job)
            ?: return failures.rememberFailedRedemption(job.serverUrl)
        val work = OneTimeWorkRequestBuilder<RedemptionWorker>()
            .setInputData(Data.Builder().putString(RedemptionWorker.JOB, secret).build())
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context).enqueue(work)
    }
}
