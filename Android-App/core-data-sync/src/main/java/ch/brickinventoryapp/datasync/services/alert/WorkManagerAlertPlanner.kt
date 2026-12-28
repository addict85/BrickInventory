package ch.brickinventoryapp.datasync.services.alert

import android.content.Context
import ch.brickinventoryapp.dataapi.device.AlertPlanner
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext
import javax.inject.Inject

/**
 * The switch in settings schedules via this path. Not on the
 * main thread: WorkManager reads from disk on first access, and that
 * crashed the app.
 */
internal class WorkManagerAlertPlanner @Inject constructor(
    @param:ApplicationContext private val context: Context,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
) : AlertPlanner {
    override suspend fun schedule(on: Boolean): Throwable? = withContext(io) {
        PriceAlertWorker.schedule(context, on)
    }
}
