package ch.brickinventoryapp.account.csv

import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.contract.GenericAdminResponse
import ch.brickinventoryapp.contract.testing.testCsvImportStatus
import ch.brickinventoryapp.data.stream.CsvImportObserver
import ch.brickinventoryapp.data.stream.CsvImportSseClient
import ch.brickinventoryapp.data.stream.CsvImportStream
import ch.brickinventoryapp.dataapi.collection.CsvImportRunner
import ch.brickinventoryapp.datacollection.testing.testSetFilesRepository
import ch.brickinventoryapp.dataremote.testing.FakeApi
import ch.brickinventoryapp.dataremote.testing.text
import ch.brickinventoryapp.model.domain.CsvImportStatusView
import ch.brickinventoryapp.model.domain.RunStatus
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.NumbersTexts
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.uistate.running
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The CSV import bar executed, ViewModel including coordinator: stream,
 * background follow-up and store in memory, API without network, time virtual. That way
 * the five seconds „bar stays“ and the growing delay of the
 * reconnection can be checked without waiting. The ViewModel starts the stream itself
 * as soon as the session is signed in; no screen triggers it.
 *
 * Counter-checks:
 *   csv-state-first  decided with the already new state → red “a running import …”
 *   csv-without-reload  NACHLADEN without `sync.stock()` → red “a running import …”
 *   csv-backoff-fixed   the delay no longer grows → red “a broken stream …”
 *   csv-cancel-silent   cancelCsvImport() does not report an error → red “the cancellation reports …”
 *   csv-follows-twice   follow() without the lock `follows` → red “a running import …”
 *                       (two connections, service started twice)
 *   csv-logout-leaves-service  no service.stop() on sign-out → red “after sign-out …”
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   csv-without-login  the ViewModel follows the CSV stream without a sign-in
 *       → red “without sign-in nobody connects, the sign-in starts the stream”
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CsvImportViewModelTest {

    private val tick = StandardTestDispatcher()
    private val fake = FakeApi()
    private lateinit var t: TestServices

    /** One sequence of events per connection; afterwards the connection stays open. */
    private class Stream(vararg follow: List<CsvImportSseClient.Event>) : CsvImportStream {
        private val rest = ArrayDeque(follow.toList())
        val connections = mutableListOf<Long>()
        var clock: () -> Long = { 0L }
        override fun stream(): Flow<CsvImportSseClient.Event> = flow {
            connections += clock()
            val sequence = rest.removeFirstOrNull() ?: awaitCancellation()
            sequence.forEach { emit(it) }
            // Like CsvImportSseClient: it ends only with Failed. A clean end would mean
            // „reconnect immediately“ for the observer and count one connection too many.
            if (sequence.lastOrNull() !is CsvImportSseClient.Event.Failed) awaitCancellation()
        }
    }

    private class Service : CsvImportRunner {
        var starts = 0
        var stops = 0
        override fun start() { starts++ }
        override fun stop() { stops++ }
    }

    @Before fun setUp() {
        Dispatchers.setMain(tick)
        t = TestServices(fake.api, io = tick)
    }

    @After fun ab() {
        Dispatchers.resetMain()
    }

    private fun status(s: String, done: Int = 0) =
        CsvImportSseClient.Event.Status(CsvImportStatusView(status = RunStatus.from(s), total = 3, done = done))

    private lateinit var coordinator: CsvImportCoordinator

    /** Signed in, as after the app's start; the ViewModel follows the import by itself. */
    private fun withVm(stream: Stream, service: Service, block: suspend TestScope.(CsvImportViewModel) -> Unit) = runTest(tick) {
        stream.clock = { testScheduler.currentTime }
        val observer = CsvImportObserver(stream, testSetFilesRepository(fake.api))
        coordinator = CsvImportCoordinator(observer, service, t.sync)
        t.session.loggedIn(admin = false)
        val vm = CsvImportViewModel(coordinator, observer, NumbersTexts, t.messages, t.session)
        try {
            block(vm)
        } finally {
            vm.viewModelScope.cancel()
        }
    }

    @Test
    fun `a running import starts the service once, finished reloads and clears after five seconds`() {
        val service = Service()
        val stream = Stream(listOf(status("running", 1), status("running", 2), status("done", 3)))
        withVm(stream, service) { vm ->
            val before = fake.callsOf("getSets")
            // A second follower (say a second ViewModel) opens no second connection.
            val second = backgroundScope.launch { coordinator.follow(t.session.state.map { it.isLoggedIn }) }
            runCurrent()
            assertEquals("started several times: one connection", 1, stream.connections.size)
            second.cancel()
            assertEquals("the service starts when starting up, not per row", 1, service.starts)
            assertEquals(3, vm.csvImportState.value.done)
            assertFalse(vm.csvImportState.value.importRun.running)

            advanceTimeBy(4_999)
            assertEquals("the bar is still shown", 3, vm.csvImportState.value.done)
            assertEquals(0, service.stops)
            advanceTimeBy(2)
            assertEquals(0, vm.csvImportState.value.done)
            assertEquals(1, service.stops)
            assertTrue("after the import the store fetches the stock", fake.callsOf("getSets") > before)
        }
    }

    @Test
    fun `a broken stream asks once and reconnects with growing delay`() {
        val service = Service()
        val error = listOf(CsvImportSseClient.Event.Failed("weg"))
        val stream = Stream(error, error, error)
        withVm(stream, service) { vm ->
            fake.responses["getCsvImportStatus"] = testCsvImportStatus(success = true, status = RunStatus.RUNNING, total = 5, done = 2)
            runCurrent()
            assertEquals("one query after the drop", 1, fake.callsOf("getCsvImportStatus"))
            assertEquals("the query fills the bar", 2, vm.csvImportState.value.done)
            assertTrue(vm.csvImportState.value.importRun.running)
            assertEquals(1, service.starts)

            advanceTimeBy(60_000)
            assertEquals("5 s, then 10 s, then 20 s", listOf(0L, 5_000L, 15_000L, 35_000L), stream.connections)
        }
    }

    @Test
    fun `after sign-out the bar is empty, the connection closed and the service stopped`() {
        val stream = Stream(listOf(status("running", 1)))
        val service = Service()
        withVm(stream, service) { vm ->
            runCurrent()
            assertTrue(vm.csvImportState.value.importRun.running)
            assertEquals(1, service.starts)
            val before = stream.connections.size
            t.session.loggedOut()
            advanceUntilIdle()
            assertFalse(vm.csvImportState.value.importRun.running)
            assertEquals(0, vm.csvImportState.value.done)
            assertEquals("the service does not keep running for the signed-out account", 1, service.stops)
            advanceTimeBy(120_000)
            assertEquals("signed out, nobody reconnects", before, stream.connections.size)
        }
    }

    @Test
    fun `without sign-in nobody connects, the sign-in starts the stream`() = runTest(tick) {
        val stream = Stream(listOf(status("running", 1)))
        stream.clock = { testScheduler.currentTime }
        val observer = CsvImportObserver(stream, testSetFilesRepository(fake.api))
        val vm = CsvImportViewModel(
            CsvImportCoordinator(observer, Service(), t.sync),
            observer,
            NumbersTexts,
            t.messages,
            t.session
        )
        try {
            advanceTimeBy(60_000)
            assertEquals("signed out, the ViewModel opens no stream", 0, stream.connections.size)
            t.session.loggedIn(admin = false)
            runCurrent()
            assertEquals(1, stream.connections.size)
            assertTrue(vm.csvImportState.value.importRun.running)
        } finally {
            vm.viewModelScope.cancel()
        }
    }

    @Test
    fun `the cancellation reports success and error`() {
        withVm(Stream(), Service()) { vm ->
            vm.cancelCsvImport()
            advanceUntilIdle()
            assertEquals("if cancelling fails, the message says so", "fehler", t.messages.text)
            t.messages.acknowledge()
            fake.responses["cancelCsvImport"] = GenericAdminResponse(success = true)
            vm.cancelCsvImport()
            advanceUntilIdle()
            assertEquals("t${R.string.csv_cancel_requested}", t.messages.text)
        }
    }
}
