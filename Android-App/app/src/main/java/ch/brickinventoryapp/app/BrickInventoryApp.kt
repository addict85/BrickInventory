package ch.brickinventoryapp.app

import android.app.ActivityManager
import android.app.Application
import android.os.Process
import androidx.work.Configuration
import androidx.work.WorkerFactory
import ch.brickinventoryapp.BuildConfig
import ch.brickinventoryapp.app.crash.CrashRecorder
import ch.brickinventoryapp.app.di.ProcessStart
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import dagger.hilt.android.HiltAndroidApp
import java.io.File
import javax.inject.Inject

@HiltAndroidApp
class BrickInventoryApp : Application(), Configuration.Provider {
    // Lazy: the isolated PDF process also creates an Application but must not open any files.
    @Inject internal lateinit var start: dagger.Lazy<ProcessStart>

    // Hilt's factory behind the data layer's lookup of former worker class names (core-data-sync).
    @Inject lateinit var workerFactory: WorkerFactory

    /**
     * WorkManager on demand instead of at start, the counterpart to tools:node="remove"
     * in the manifest: without this interface the first access throws „WorkManager is
     * not initialized properly“. Hilt's factory builds the @HiltWorker.
     */
    override val workManagerConfiguration: Configuration
        get() = Configuration.Builder().setWorkerFactory(workerFactory).build()

    /** Not injected: onCreate installs it before Hilt builds anything, since a crash during that is the
     * one most worth a report. Settings shows the newest (CrashReportViewModel, via AppModule). */
    internal val crashes: CrashRecorder by lazy {
        CrashRecorder(File(noBackupFilesDir, "crashes"), "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
    }

    override fun onCreate() {
        // Before Hilt builds anything: a crash while it does is the one most worth a report.
        if (!Process.isIsolated()) crashes.install()
        super.onCreate()
        // In the render process (ui/pdf/PdfRenderService) there are neither files nor an account.
        if (Process.isIsolated()) return
        start.get().inBackground {
            catchUnlessCancelled { crashes.takeExitReasons(getSystemService(ActivityManager::class.java), packageName) }
        }
        start.get().run(this)
    }
}
