package ch.brickinventoryapp.data

import ch.brickinventoryapp.data.di.applicationFailures
import ch.brickinventoryapp.model.util.CrashReports
import ch.brickinventoryapp.resources.log.Logger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * An uncaught failure on the application scope is logged and kept as a report, and the scope lives on.
 *
 * Counter-checks:
 *   A  the scope built without applicationFailures() (as before) → red “a failed job leaves a report …”: the failure
 *      reaches the thread's uncaught-exception handler, which ends the process on the device
 *   B  in applicationFailures() the recordFailure() call removed → red “a failed job leaves a report …” (no report)
 *   C  recordFailure() not wrapped in runCatching → red “a recorder that throws …” (the handler's own failure
 *      reaches the thread's handler)
 */
class ApplicationScopeFailureTest {

    private val warnings = mutableListOf<String>()
    private val uncaught = mutableListOf<Throwable>()
    private val previous = Thread.currentThread().uncaughtExceptionHandler

    @Before
    fun catchUncaught() {
        Thread.currentThread().setUncaughtExceptionHandler { _, e -> uncaught += e }
    }

    @After
    fun restore() {
        Thread.currentThread().uncaughtExceptionHandler = previous
    }

    private val reports = mutableListOf<String>()
    private val logger = object : Logger {
        override fun note(tag: String, text: String) = Unit
        override fun warning(tag: String, text: String, error: Throwable?) {
            warnings += "$tag ${error?.javaClass?.simpleName}"
        }
    }

    private fun recorder(fails: Boolean = false) = object : CrashReports {
        override fun latest(): String? = null
        override fun delete() = Unit
        override fun recordFailure(thread: String?, error: Throwable) {
            if (fails) error("disk full")
            reports += error.javaClass.simpleName
        }
    }

    @Test
    fun `a failed job leaves a report and the scope keeps running`() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined + applicationFailures(logger, recorder()))

        scope.launch { throw IllegalStateException("widget redraw") }
        var after = false
        scope.launch { after = true }

        assertEquals(listOf("ApplicationScope IllegalStateException"), warnings)
        assertEquals(listOf("IllegalStateException"), reports)
        assertTrue("the next job still ran", after && scope.isActive)
        assertEquals(emptyList<Throwable>(), uncaught)
    }

    @Test
    fun `a cancelled job is no failure`() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined + applicationFailures(logger, recorder()))

        scope.launch { awaitCancellation() }.cancel()

        assertEquals(emptyList<String>(), warnings + reports)
    }

    @Test
    fun `a recorder that throws does not turn into a second failure`() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined + applicationFailures(logger, recorder(fails = true)))

        scope.launch { throw IllegalArgumentException("filter write") }

        assertEquals(listOf("ApplicationScope IllegalArgumentException"), warnings)
        assertEquals(emptyList<Throwable>(), uncaught)
        assertTrue(scope.isActive)
    }
}
