package ch.brickinventoryapp.datasync

import androidx.work.ListenableWorker
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.testing.WorkManagerTestInitHelper
import androidx.work.workDataOf
import ch.brickinventoryapp.datasync.services.WorkerHarness
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * A change made after an outage does not wait behind the backoff of a run that failed during it: the scheduled run is
 * replaced and starts at once.
 *
 * Counter-check (seen red):
 *   A  WorkManagerPlanner always with APPEND_OR_REPLACE → two entries, the new one BLOCKED.
 */
@RunWith(RobolectricTestRunner::class)
class OutboxPlanTest {
    private var runs = 0
    private val harness = WorkerHarness { context, _, params ->
        object : Worker(context, params) {
            override fun doWork(): ListenableWorker.Result {
                runs++
                return if (runs == 1) ListenableWorker.Result.retry() else ListenableWorker.Result.success(workDataOf("run" to runs))
            }
        }
    }

    private fun works() = WorkManager.getInstance(harness.ctx).getWorkInfosForUniqueWork(OutboxWorker.STORED_WORK_NAME).get()
    private fun networkBack() = works().forEach { WorkManagerTestInitHelper.getTestDriver(harness.ctx)!!.setAllConstraintsMet(it.id) }

    @Test
    fun `a new change replaces a run that waits in backoff`() = runBlocking {
        val planner = WorkManagerPlanner(harness.ctx)
        planner.scheduleWork(userChange = true)
        networkBack()
        assertEquals("failed once, now in backoff", listOf(WorkInfo.State.ENQUEUED to 1), works().map { it.state to it.runAttemptCount })

        planner.scheduleWork(userChange = true)
        assertEquals("one fresh run, not one behind the other", listOf(WorkInfo.State.ENQUEUED to 0), works().map { it.state to it.runAttemptCount })
        networkBack()

        assertEquals(listOf(WorkInfo.State.SUCCEEDED), works().map { it.state })
        assertEquals(2, runs)
    }
}
