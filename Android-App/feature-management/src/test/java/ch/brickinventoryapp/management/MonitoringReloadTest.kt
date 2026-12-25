package ch.brickinventoryapp.management

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.data.message.MessageQueue
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.datacollection.account.testing.testManagementRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.management.ui.viewmodel.MonitoringViewModel
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * After a change in monitoring, what the server made of it is shown:
 * a set schedule is fetched anew (the server normalizes "7:5" to "07:05"),
 * and after clearing the cache the numbers come anew. Against a test server.
 *
 * Counter-checks (measured red as patches, not compilable locally, measured by CI):
 *   schedule-without-reload   loadJobs() removed after setJobSchedule → red “after setting …”
 *   cache-clear-without-numbers  MonitoringSettings.emptyCache without load() after clearCache → red “after clearing …”
 *   monitoring-log-window-not-saved  loadLog() without `saved[LOG_MINUTES]` → red “the chosen log
 *                                    window survives a process death”
 */
class MonitoringReloadTest {

    private val paths = PathServer(
        "/api/v2/admin/job-schedule" to """{"success":true}""",
        "/api/v2/admin/jobs" to """{"success":true,"jobs":{},"schedules":{"prices":{"type":"daily","time":"07:05"}}}""",
        "/api/v2/admin/cache-clear" to """{"success":true}""",
        "/api/v2/admin/logs" to """{"success":true}""",
    )
    private val folder = File(System.getProperty("java.io.tmpdir"), "bim-mon-nach-${System.nanoTime()}").apply { mkdirs() }
    private val api = TestApi.forTarget(paths.server)
    private val saved = SavedStateHandle()
    private val vm = monitoringVm(saved)

    private fun monitoringVm(handle: SavedStateHandle) =
        MonitoringViewModel(testManagementRepository(api), testAccountRepository(api), MessageQueue(), handle)

    @After
    fun tearDown() {
        paths.server.shutdown()
        folder.deleteRecursively()
    }

    @Test
    fun `after setting a schedule what the server makes of it applies`() = runTest {
        assertTrue(vm.setJobSchedule("prices", "7:5", null) is Outcome.Success)
        assertEquals(listOf("POST /api/v2/admin/job-schedule", "GET /api/v2/admin/jobs"), paths.requests.toList())
        assertEquals("07:05", vm.current.value.jobSchedules["prices"]?.time)
    }

    @Test
    fun `the chosen log window survives a process death`() = runTest {
        vm.loadLog(60)
        assertEquals(60, monitoringVm(saved.afterProcessDeath()).managementState.value.logMinutes)
    }

    @Test
    fun `after clearing the cache the numbers come anew`() = runTest {
        assertTrue(vm.settings.emptyCache(everything = true) is Outcome.Success)
        val after = paths.requests.toList().drop(1)
        assertEquals("POST /api/v2/admin/cache-clear", paths.requests.first())
        assertTrue("the cache figures are not fetched again: $after", "GET /api/v2/admin/cache-stats" in after)
    }
}

/** What a recreated ViewModel finds after a process death: only the values saved in the handle. */
private fun SavedStateHandle.afterProcessDeath() = SavedStateHandle(keys().associateWith { get<Any?>(it) })
