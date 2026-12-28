package ch.brickinventoryapp.datasync.services

import android.content.Context
import androidx.work.ListenableWorker
import androidx.work.WorkerFactory
import androidx.work.WorkerParameters
import ch.brickinventoryapp.datasync.services.alert.PriceAlertWorker
import ch.brickinventoryapp.datasync.services.service.CsvImportWorker
import ch.brickinventoryapp.datasync.services.service.PartListsCleaner
import ch.brickinventoryapp.datasync.services.service.PdfExportWorker
import ch.brickinventoryapp.resources.log.AppLog

/**
 * WorkManager stores the worker's class name with every job, the periodic price alert included. Jobs written
 * under an earlier package of a worker still name it, so this factory resolves those names to the current class
 * before Hilt, and builds a worker without Hilt the way WorkManager's own fallback would.
 */
internal class RenamedWorkerFactory(private val delegate: WorkerFactory) : WorkerFactory() {
    override fun createWorker(appContext: Context, workerClassName: String, workerParameters: WorkerParameters): ListenableWorker? {
        val current = RENAMED_WORKERS[workerClassName] ?: return delegate.createWorker(appContext, workerClassName, workerParameters)
        return delegate.createWorker(appContext, current, workerParameters) ?: byReflection(appContext, current, workerParameters)
    }

    /** Like WorkManager's fallback: a worker without the plain constructor is logged and skipped, never thrown. */
    private fun byReflection(appContext: Context, name: String, parameters: WorkerParameters): ListenableWorker? = try {
        Class.forName(name).asSubclass(ListenableWorker::class.java)
            .getDeclaredConstructor(Context::class.java, WorkerParameters::class.java)
            .newInstance(appContext, parameters)
    } catch (e: ReflectiveOperationException) {
        AppLog.warning("RenamedWorkerFactory", "Could not build $name", e)
        null
    }
}

/** Former class name → current one; an entry stays as long as a job may still carry the former name. */
internal val RENAMED_WORKERS: Map<String, String> = mapOf(
    "ch.brickinventoryapp.services.alarm.PriceAlarmWorker" to PriceAlertWorker::class.java.name,
    "ch.brickinventoryapp.datasync.services.alarm.PriceAlarmWorker" to PriceAlertWorker::class.java.name,
    "ch.brickinventoryapp.services.service.CsvImportWorker" to CsvImportWorker::class.java.name,
    "ch.brickinventoryapp.services.service.PdfExportWorker" to PdfExportWorker::class.java.name,
    "ch.brickinventoryapp.services.service.PartListsCleaner" to PartListsCleaner::class.java.name,
)
