package ch.brickinventoryapp.datasync.services

import android.app.Notification
import android.content.Context
import androidx.work.ListenableWorker
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.WorkerFactory
import androidx.work.WorkerParameters
import androidx.work.testing.TestListenableWorkerBuilder
import ch.brickinventoryapp.data.stream.CsvImportSseClient
import ch.brickinventoryapp.datacollection.testing.testSetFilesRepository
import ch.brickinventoryapp.dataremote.di.Scopes
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.dataremote.testing.TestAppLanguage
import ch.brickinventoryapp.datasync.services.service.AndroidCsvNotifier
import ch.brickinventoryapp.datasync.services.service.CsvImportWorker
import ch.brickinventoryapp.datasync.services.service.WorkManagerCsvImportRunner
import ch.brickinventoryapp.model.domain.CsvImportStatusView
import ch.brickinventoryapp.model.domain.RunStatus
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.resources.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The CSV import's worker against a test server: it follows the stream, shows the progress and leaves exactly the
 * final notice; the runner enqueues one watch and cancels it again.
 *
 * Counter-checks (seen red):
 *   csv-finished-silent    AndroidCsvNotifier.finished() posts nothing → red „the final notice …“
 *   csv-progress-text      progress() without the current set → red „the progress names …“
 *   csv-stop-ignored       WorkManagerCsvImportRunner.stop() cancels another name → red: the watch never ends (timeout)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class CsvImportWorkerTest {

    private val server = MockWebServer().apply { start() }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val harness = WorkerHarness()

    @After
    fun tearDown() {
        scope.cancel()
        server.shutdown()
    }

    private fun status(status: String, done: Int, current: String? = null) =
        """data: {"success":true,"status":"$status","total":10,"done":$done,""" +
            """"current":${current?.let { "\"$it\"" } ?: "null"},"error":null}""" + "\n\n"

    private fun worker(): CsvImportWorker = TestListenableWorkerBuilder<CsvImportWorker>(harness.ctx)
        .setWorkerFactory(object : WorkerFactory() {
            override fun createWorker(appContext: Context, workerClassName: String, workerParameters: WorkerParameters) =
                CsvImportWorker(
                    appContext,
                    workerParameters,
                    testSetFilesRepository(TestApi.forTarget(server)),
                    CsvImportSseClient(redirectingClient(server), BrickJson),
                    TestAppLanguage,
                )
        })
        .build()

    @Test
    fun `a finished import leaves the final notice and the worker succeeds`() = runBlocking {
        server.enqueue(
            MockResponse().setHeader("Content-Type", "text/event-stream")
                .setBody(status("running", 3, "10294 Titanic") + status("done", 10))
        )
        assertEquals(ListenableWorker.Result.success(), worker().doWork())
        val notice: Notification? = harness.notification(NOTIFICATION_ID)
        assertEquals("the final notice", harness.ctx.getString(R.string.notif_csv_done), harness.text(notice))
        assertFalse("it can be swiped away", (notice!!.flags and Notification.FLAG_ONGOING_EVENT) != 0)
    }

    @Test
    fun `the progress names done, total and the current set`() {
        val notifier = AndroidCsvNotifier(harness.ctx, TestAppLanguage)
        notifier.progress(CsvImportStatusView(RunStatus.RUNNING, 10, 3, "10294 Titanic"))
        val bar = harness.notification(NOTIFICATION_ID)!!
        assertEquals("the progress names the set", "3 / 10 – 10294 Titanic", harness.text(bar))
        assertEquals(10, bar.extras.getInt(Notification.EXTRA_PROGRESS_MAX))
        assertEquals(3, bar.extras.getInt(Notification.EXTRA_PROGRESS))
        notifier.progress(CsvImportStatusView(RunStatus.RUNNING))
        val withoutTotal = harness.text(harness.notification(NOTIFICATION_ID))
        assertEquals("without a total", harness.ctx.getString(R.string.notif_csv_importing), withoutTotal)
        notifier.clear()
        assertNull("clear removes the bar", harness.notification(NOTIFICATION_ID))
    }

    @Test
    fun `the runner enqueues one watch and stop cancels it`() = runBlocking {
        val runner = WorkManagerCsvImportRunner(harness.ctx, Scopes(scope, Dispatchers.IO, Dispatchers.Unconfined))
        val wm = WorkManager.getInstance(harness.ctx)
        runner.start()
        runner.start()
        val enqueued = withTimeout(10_000) { wm.getWorkInfosForUniqueWorkFlow(NAME).first { it.isNotEmpty() } }
        assertEquals("the same import is watched once", 1, enqueued.size)
        runner.stop()
        val stopped = withTimeout(10_000) {
            wm.getWorkInfoByIdFlow(enqueued.single().id).filterNotNull().first { it.state.isFinished }
        }
        assertEquals("stop cancels the watch", WorkInfo.State.CANCELLED, stopped.state)
    }

    private companion object {
        const val NOTIFICATION_ID = 42
        const val NAME = "csv-import-watch"
    }
}
