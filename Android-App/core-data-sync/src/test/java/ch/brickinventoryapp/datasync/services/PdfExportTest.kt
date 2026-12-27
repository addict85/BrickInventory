package ch.brickinventoryapp.datasync.services

import android.content.pm.ProviderInfo
import androidx.work.ListenableWorker
import androidx.work.WorkInfo
import androidx.work.testing.TestListenableWorkerBuilder
import ch.brickinventoryapp.data.testing.testPartListVault
import ch.brickinventoryapp.data.testing.testPdfJobStream
import ch.brickinventoryapp.dataapi.parts.ExportResult
import ch.brickinventoryapp.dataapi.parts.PdfFailure
import ch.brickinventoryapp.datacollection.testing.testSetFilesRepository
import ch.brickinventoryapp.dataremote.di.Scopes
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.dataremote.testing.TestAppLanguage
import ch.brickinventoryapp.datasync.services.service.PartListsProvider
import ch.brickinventoryapp.datasync.services.service.PdfExportManager
import ch.brickinventoryapp.datasync.services.service.PdfExportState
import ch.brickinventoryapp.datasync.services.service.PdfExportWorker
import ch.brickinventoryapp.datasync.services.service.ServiceExport
import ch.brickinventoryapp.datasync.services.service.SessionWorkers
import ch.brickinventoryapp.model.domain.PartListJob
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.resources.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.util.concurrent.atomic.AtomicInteger

/**
 * The PDF export end to end against a test server: ServiceExport starts the job, the worker waits for it in
 * WorkManager, downloads the PDF into the vault and posts the final notification; errors reach both the caller
 * and the notification.
 *
 * Counter-checks (seen red):
 *   A  pdf-no-cleaner     follow() without PartListsCleaner.scheduleWork → red „the cleaner is scheduled …“
 *   B  stop() leaving current as it is → red „a sign-out during the download …“
 *   pdf-ready-silent      AndroidPdfNotifier.ready() posts nothing → red „the tap notification …“
 *   pdf-job-error-lost    applyChange drops the server's sentence (Job(null)) → red „the server's sentence …“
 *   pdf-no-polling        questionAbUntilDone gives up at once (Timeout) → red „without a stream …“
 *   pdf-old-job-writes    follow() without the „newer job“ check → red „an older worker …“
 *   pdf-start-failure     start() returns on a failed start without fail() → red: generate() times out
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class PdfExportTest {

    private val pdf = ByteArray(400) { (it % 7).toByte() }

    /** Per job: the stream's events, or null for „no stream“ (404, older server). */
    private var streamEvents: String? = event("done")
    private var startStatus = 200
    private var polled = 0
    private val downloads = AtomicInteger()
    private var atDownload: () -> Unit = {}

    private val server = MockWebServer().apply {
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                return when {
                    path.endsWith("/partslist-pdf") && startStatus == 200 -> json("""{"success":true,"jobId":"j1"}""")
                    path.endsWith("/partslist-pdf") -> MockResponse().setResponseCode(startStatus).setBody("""{"error":"kaputt"}""")
                    path.contains("/stream/") -> streamEvents?.let {
                        MockResponse().setHeader("Content-Type", "text/event-stream").setBody(it)
                    } ?: MockResponse().setResponseCode(404)
                    path.contains("/status/") -> {
                        polled++
                        json(state("done"))
                    }
                    path.contains("/download/") -> MockResponse().also {
                        downloads.incrementAndGet()
                        atDownload()
                    }.setBody(okio.Buffer().write(pdf))
                    else -> MockResponse().setResponseCode(500)
                }
            }
        }
        start()
    }

    private val area = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val harness: WorkerHarness = WorkerHarness { ctx, name, params ->
        if (name == PdfExportWorker::class.java.name) PdfExportWorker(ctx, params, manager, TestAppLanguage) else null
    }
    private val vault = testPartListVault()
    private val manager: PdfExportManager = PdfExportManager(
        testSetFilesRepository(TestApi.forTarget(server)),
        testPdfJobStream(redirectingClient(server)),
        vault,
        Scopes(area, Dispatchers.IO, Dispatchers.Unconfined),
        harness.ctx,
        Clock.System,
    )

    // The provider is declared in the app manifest only; the tap notification reads its authority from there.
    @Before
    fun declareProvider() {
        val info = ProviderInfo().apply {
            name = PartListsProvider::class.java.name
            authority = "${harness.ctx.packageName}.teileliste"
            applicationInfo = harness.ctx.applicationInfo
        }
        shadowOf(harness.ctx.packageManager).getInternalMutablePackageInfo(harness.ctx.packageName).providers = arrayOf(info)
    }

    @After
    fun tearDown() {
        area.cancel()
        server.shutdown()
    }

    private fun json(body: String) = MockResponse().setHeader("Content-Type", "application/json").setBody(body)

    private fun state(status: String, error: String? = null) =
        """{"success":true,"status":"$status","error":${error?.let { "\"$it\"" } ?: "null"},"etaSeconds":null,"missingImages":null}"""

    private fun event(status: String, error: String? = null) = "data: ${state(status, error)}\n\n"

    private val job = PartListJob(listOf(PartListJob.Set("10294", "Titanic")), emptyList())

    /** generate() as the parts list calls it, with the worker run by the test driver once it is enqueued. */
    private fun export(): Pair<ExportResult, WorkInfo?> = runBlocking {
        withTimeout(30_000) {
            val result = async(Dispatchers.IO) { ServiceExport(manager, harness.ctx).generate(job) }
            while (harness.work(WORK) == null && !result.isCompleted) kotlinx.coroutines.delay(10)
            val info = harness.work(WORK)?.let { harness.runToEnd(WORK) }
            result.await() to info
        }
    }

    @Test
    fun `a finished export lands in the vault, schedules the cleaner and posts the tap notification`() {
        val (result, info) = export()
        val file = (result as ExportResult.FileEntry).file
        assertEquals(WorkInfo.State.SUCCEEDED, info?.state)
        assertArrayEquals("the vault holds the downloaded PDF", pdf, vault.read(harness.ctx.filesDir))
        assertTrue(file.isFile)
        assertNotNull("the cleaner is scheduled with the file", harness.work("teileliste-aufraeumen"))
        val done = harness.notification(DONE_ID)
        assertEquals("the tap notification is posted", harness.ctx.getString(R.string.notif_pdf_done_tap), harness.text(done))
        assertNotNull("it opens the PDF", done?.contentIntent)
        assertNull("the bar is gone", harness.notification(PROGRESS_ID))
    }

    @Test
    fun `a job the server reports failed ends with the server's sentence`() {
        streamEvents = event("running") + event("error", "Bilder fehlen")
        val (result, info) = export()
        assertEquals("the server's sentence reaches the caller", PdfFailure.Job("Bilder fehlen"), (result as ExportResult.Failure).reason)
        assertEquals(WorkInfo.State.SUCCEEDED, info?.state)
        val text = harness.text(harness.notification(DONE_ID)).orEmpty()
        assertTrue("the server's sentence is in the notification: $text", text.contains("Bilder fehlen"))
        assertNull("nothing was stored", vault.read(harness.ctx.filesDir))
    }

    @Test
    fun `without a stream the worker asks for the status until the job is done`() {
        streamEvents = null
        val (result, _) = export()
        assertTrue("without a stream the export still finishes: $result", result is ExportResult.FileEntry)
        assertEquals(1, polled)
    }

    @Test
    fun `a refused start reports the server error and schedules no worker`() {
        startStatus = 503
        val (result, info) = export()
        val reason = (result as ExportResult.Failure).reason
        assertEquals(503, ((reason as PdfFailure.Fetch).error as Outcome.Failure.Server).status)
        assertNull("no worker for a job that does not exist", info)
    }

    @Test
    fun `a replaced job neither writes the state nor reports`() = runBlocking {
        val (first, _) = export()
        val done = manager.state.value
        assertTrue(first is ExportResult.FileEntry)
        assertEquals("an older worker after a newer job ends quietly", PdfExportState.Idle, manager.follow("older"))
        assertEquals("a replaced job leaves the newer state", done, manager.state.value)
    }

    @Test
    fun `a sign-out during the download leaves no file, no notification and no job behind`() {
        val session = SessionWorkers(manager, harness.ctx, Scopes(area, Dispatchers.IO, Dispatchers.Unconfined))
        atDownload = { runBlocking { withTimeout(10_000) { session.stop() } } }
        runBlocking {
            manager.commission(job)
            withTimeout(10_000) { while (harness.work(WORK) == null) kotlinx.coroutines.delay(10) }
        }
        val info = harness.runToEnd(WORK)
        // The download answered after the sign-out; whatever the worker still does with it happens now.
        assertEquals("the download was under way", 1, downloads.get())
        assertEquals(WorkInfo.State.CANCELLED, info.state)
        assertEquals("the late download is not followed any more", PdfExportState.Idle, runBlocking { manager.follow("j1") })
        assertNull("the signed-out account's parts list came back", vault.read(harness.ctx.filesDir))
        assertNull("nothing announces it", harness.notification(DONE_ID))
        assertNull("nor would it be put later", manager.ifCurrent("j1") { "put" })
        assertEquals(PdfExportState.Idle, manager.state.value)
    }

    @Test
    fun `a worker without a job fails at once`() = runBlocking {
        val worker = TestListenableWorkerBuilder<PdfExportWorker>(harness.ctx).setWorkerFactory(harness.factory).build()
        assertEquals(ListenableWorker.Result.failure(), worker.doWork())
    }

    private companion object {
        const val WORK = "pdf-export"
        const val PROGRESS_ID = 43
        const val DONE_ID = 44
    }
}
