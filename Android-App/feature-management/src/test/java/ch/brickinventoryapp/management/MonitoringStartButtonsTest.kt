package ch.brickinventoryapp.management

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.data.message.MessageQueue
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.datacollection.account.testing.testManagementRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.text
import ch.brickinventoryapp.management.ui.viewmodel.Jobstart
import ch.brickinventoryapp.management.ui.viewmodel.MonitoringViewModel
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.dataOrNull
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The start buttons and the queue run in the ViewModel: the screen only calls
 * `launch(job)`, state and message come from the ViewModel, resetting after
 * four seconds happens on the test clock.
 *
 * Counter-checks (measured red as patches):
 *   start-button-stays-started      resetting after STARTED_MS removed → red “a start button shows …”
 *   start-button-failure-silent      failure without a message → red “a failed start reports …”
 *   queue-error-swallowed queue error treated as an empty list → red “a failed queue …”
 *   The cause dropped from a failure (Message.Resource(sentence) without values) → red “a failed start
 *   reports …”, “a failed removal names …” and “a failed save names …” (not locally runnable,
 *   to be checked in CI).
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   B  withoutQueueEntry returns the state unchanged → red “undo keeps …” (entry still listed while marked)
 *
 * Counter-checks (planned, verify in test phase):
 *   A  remove() calls queue.remove directly again → red “undo keeps a queue entry …” (DELETE sent)
 */
@OptIn(ExperimentalCoroutinesApi::class)
class MonitoringStartButtonsTest {

    private val paths = PathServer(
        "/api/v2/admin/trigger-price-job" to """{"success":true}""",
        "/api/v2/admin/reimport-instructions" to """{"success":true,"enqueued":3}""",
    )
    private val channel = MessageQueue()

    private fun TestScope.vm(): MonitoringViewModel {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        val api = paths.onTick()
        return MonitoringViewModel(testManagementRepository(api), testAccountRepository(api), channel, SavedStateHandle())
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
        paths.server.shutdown()
    }

    @Test
    fun `a start button shows starting, then started, after four seconds its label again`() = runTest {
        val vm = vm()
        vm.launch(Jobstart.PRICE_RUN)
        assertEquals(Message.Resource(R.string.monitoring_starting), vm.current.value.buttons[Jobstart.PRICE_RUN])
        runCurrent()
        assertEquals(Message.Resource(R.string.monitoring_started), vm.current.value.buttons[Jobstart.PRICE_RUN])
        vm.launch(Jobstart.PRICE_RUN)
        runCurrent()
        assertEquals("a second tap does not start again", 1, paths.requestsTo("trigger-price-job").size)
        advanceTimeBy(4_001)
        assertEquals(emptyMap<Jobstart, Message>(), vm.current.value.buttons)
    }

    @Test
    fun `the instructions name the number of queued sets`() = runTest {
        val vm = vm()
        vm.launch(Jobstart.INSTRUCTIONS)
        runCurrent()
        assertEquals(Message.Quantity(R.plurals.monitoring_reimport_enqueued, 3), vm.current.value.buttons[Jobstart.INSTRUCTIONS])
    }

    @Test
    fun `a failed start reports and releases the button`() = runTest {
        paths.codes["/api/v2/admin/catalog-images"] = 500
        val vm = vm()
        vm.launch(Jobstart.CATALOG_IMAGES)
        runCurrent()
        assertCause(R.string.monitoring_start_error, channel.message.value)
        assertEquals(emptyMap<Jobstart, Message>(), vm.current.value.buttons)
    }

    @Test
    fun `a failed removal names the set and the cause`() = runTest {
        paths.responses["/api/v2/admin/brickset-queue"] = """{"success":true,"count":0,"entries":[]}"""
        paths.codes["/api/v2/admin/brickset-queue/75192"] = 500
        val vm = vm()
        vm.remove("75192")
        vm.queueRemoval.execute()
        runCurrent()
        val m = channel.message.value as Message.Resource
        assertEquals(R.string.monitoring_delete_error, m.id)
        assertEquals("75192", m.values.first())
        assertTrue("without a reason: ${m.values}", m.values.last() is Message)
    }

    @Test
    fun `a failed save names the cause instead of staying silent`() = runTest {
        paths.codes["/api/v2/admin/cache-ttl"] = 500
        val vm = vm()
        vm.settings.saveCacheDuration(12)
        runCurrent()
        assertCause(R.string.monitoring_save_failed, channel.message.value)
    }

    /** The sentence [id] with exactly one value, and that value is the failure's own message. */
    private fun assertCause(id: Int, m: Message?) {
        val r = m as? Message.Resource ?: throw AssertionError("no message: $m")
        assertEquals(id, r.id)
        assertTrue("without a reason: ${r.values}", r.values.single() is Message)
    }

    @Test
    fun `a failed queue shows the error instead of an empty list`() = runTest {
        paths.codes["/api/v2/admin/brickset-queue"] = 500
        val vm = vm()
        vm.showQueue()
        runCurrent()
        assert(vm.current.value.queue is Load.Failure) { "shows: ${vm.current.value.queue}" }
    }

    @Test
    fun `retrying reports the set number`() = runTest {
        paths.responses["/api/v2/admin/brickset-queue/75192/retry"] = """{"success":true}"""
        paths.responses["/api/v2/admin/brickset-queue"] = """{"success":true,"count":0,"entries":[]}"""
        val vm = vm()
        vm.retry("75192")
        runCurrent()
        assertEquals("t${R.string.monitoring_retry_queued}(75192)", channel.text)
    }

    @Test
    fun `undo keeps a queue entry that was removed and sends nothing`() = runTest {
        paths.responses["/api/v2/admin/brickset-queue"] = """{"success":true,"total":1,"page":1,"page_size":50,"count":1,
            "entries":[{"created_at":null,"set_number":"75192","name":"Falke","attempts":2,"retry_after":null,"last_error":null}]}"""
        val vm = vm()
        backgroundScope.launch { vm.state.collect {} }
        vm.showQueue()
        runCurrent()
        assertEquals(listOf("75192"), vm.state.value.queue.dataOrNull()?.map { it.setNumber })
        vm.remove("75192")
        runCurrent()
        assertEquals("hidden while marked", emptyList<String>(), vm.state.value.queue.dataOrNull()?.map { it.setNumber })
        vm.queueRemoval.undo()
        runCurrent()
        assertEquals("back after undo", listOf("75192"), vm.state.value.queue.dataOrNull()?.map { it.setNumber })
        assertTrue("nothing deleted", paths.requests.none { it.startsWith("DELETE") })
    }
}
