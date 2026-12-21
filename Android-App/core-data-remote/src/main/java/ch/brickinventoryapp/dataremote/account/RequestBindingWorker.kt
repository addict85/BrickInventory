package ch.brickinventoryapp.dataremote.account

import android.content.Context
import androidx.hilt.work.HiltWorker
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import dagger.assisted.Assisted
import dagger.assisted.AssistedInject
import dagger.hilt.android.qualifiers.ApplicationContext
import java.util.concurrent.TimeUnit
import javax.inject.Inject

/** One binding attempt; the decisions stand in [RequestBindingImpl.attempt]. */
@HiltWorker
internal class RequestBindingWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    private val binding: RequestBindingImpl,
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = when (binding.attempt()) {
        BindingStep.DONE -> Result.success()
        BindingStep.AGAIN -> Result.retry()
        BindingStep.GIVEN_UP -> Result.failure()
    }
}

/**
 * WorkManager's shortest backoff, doubled: 10 s up to 320 s gives six retries inside the server's ten minutes.
 * One job per sign-in; a new sign-in replaces the old one.
 */
internal class WorkManagerBinding @Inject constructor(
    @param:ApplicationContext private val context: Context,
) : BindingSchedule {
    override fun start() {
        val work = OneTimeWorkRequestBuilder<RequestBindingWorker>()
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, BACKOFF_S, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(NAME, ExistingWorkPolicy.REPLACE, work)
    }

    override fun cancel() {
        WorkManager.getInstance(context).cancelUniqueWork(NAME)
    }

    private companion object {
        const val NAME = "request_binding"
        const val BACKOFF_S = 10L
    }
}
