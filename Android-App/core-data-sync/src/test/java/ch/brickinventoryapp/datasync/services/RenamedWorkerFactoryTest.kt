package ch.brickinventoryapp.datasync.services

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.work.ListenableWorker
import androidx.work.WorkerFactory
import androidx.work.WorkerParameters
import androidx.work.testing.TestListenableWorkerBuilder
import ch.brickinventoryapp.datasync.services.alert.PriceAlertWorker
import ch.brickinventoryapp.datasync.services.service.PartListsCleaner
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Jobs WorkManager stored under a worker's former class name still start: Hilt gets the current name, and a
 * worker without Hilt is built by reflection on the current class. Unknown names pass through unchanged.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  createWorker passes workerClassName instead of the mapped name to the delegate → red „Hilt gets the current name“
 *   D  the row of the latest former name of PriceAlertWorker removed → red „Hilt gets the current name“
 *
 * Counter-checks (not measured):
 *   B  the reflection fallback removed (delegate result returned as is) → red „a worker without Hilt …“
 *   C  the PartListsCleaner row removed from RENAMED_WORKERS → red „a worker without Hilt …“
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class RenamedWorkerFactoryTest {
    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val asked = mutableListOf<String>()
    private val hilt = object : WorkerFactory() {
        override fun createWorker(appContext: Context, workerClassName: String, workerParameters: WorkerParameters): ListenableWorker? {
            asked += workerClassName
            return null
        }
    }

    /** Runs [name] through the factory with real parameters, which only WorkManager's test builder hands out. */
    private fun create(name: String): ListenableWorker? {
        var made: ListenableWorker? = null
        TestListenableWorkerBuilder<PartListsCleaner>(ctx).setWorkerFactory(object : WorkerFactory() {
            override fun createWorker(appContext: Context, workerClassName: String, workerParameters: WorkerParameters): ListenableWorker {
                made = RenamedWorkerFactory(hilt).createWorker(appContext, name, workerParameters)
                return PartListsCleaner(appContext, workerParameters)
            }
        }).build()
        return made
    }

    @Test
    fun `Hilt gets the current name`() {
        create("ch.brickinventoryapp.services.alarm.PriceAlarmWorker")
        create("ch.brickinventoryapp.datasync.services.alarm.PriceAlarmWorker")
        assertEquals(List(2) { PriceAlertWorker::class.java.name }, asked)
    }

    @Test
    fun `a worker without Hilt is built under its former name`() {
        val worker = create("ch.brickinventoryapp.services.service.PartListsCleaner")
        assertTrue("built: $worker", worker is PartListsCleaner)
    }

    @Test
    fun `an unknown name passes through unchanged`() {
        assertEquals(null, create("ch.example.OtherWorker"))
        assertEquals(listOf("ch.example.OtherWorker"), asked)
    }
}
