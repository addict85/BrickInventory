package ch.brickinventoryapp.datasync.services

import android.content.ContextWrapper
import ch.brickinventoryapp.datasync.services.alert.PriceAlertWorker
import ch.brickinventoryapp.datasync.services.alert.WorkManagerAlertPlanner
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.coroutines.CoroutineContext

/**
 * Scheduling the price alert must not crash the app: WorkManager boots up on first
 * access and can fail doing so. Run against a context without an app, where
 * WorkManager.getInstance() throws; that the ViewModel reports the error is checked by
 * AlertMessagesViewModelTest.
 *
 * Counter-checks (measured red as patches in CI):
 *   schedule-throws         schedule() passes the error on (getOrThrow) → red „einplanen meldet …“
 *   scheduler-in-caller      WorkManagerAlertPlanner without withContext(io) → red „der Planer wechselt …“
 */
class AlertScheduleTest {

    /** Without an Application: WorkManager finds no configuration and throws. */
    private val withoutApp = object : ContextWrapper(null) {}

    /** Counts how often work switches to it. */
    private class CountingDispatcher : CoroutineDispatcher() {
        var switch = 0
        override fun dispatch(context: CoroutineContext, block: Runnable) {
            switch++
            Dispatchers.Default.dispatch(context, block)
        }
    }

    @Test
    fun `scheduling reports an error of the WorkManager instead of throwing`() {
        assertNotNull("WorkManager without configuration and still no error?", PriceAlertWorker.schedule(withoutApp, on = true))
        assertNotNull(PriceAlertWorker.schedule(withoutApp, on = false))
    }

    @Test
    fun `the scheduler switches to its dispatcher for WorkManager`() = runBlocking {
        val io = CountingDispatcher()
        val error = WorkManagerAlertPlanner(withoutApp, io).schedule(true)
        assertNotNull(error)
        assertTrue("WorkManager ran on the caller's thread (at the switch: the main thread)", io.switch > 0)
    }
}
