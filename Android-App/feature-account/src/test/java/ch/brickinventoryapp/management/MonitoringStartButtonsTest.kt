package ch.brickinventoryapp.management

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.data.message.MessageQueue
import ch.brickinventoryapp.dataaccount.testing.testAccountRepository
import ch.brickinventoryapp.dataaccount.testing.testManagementRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.text
import ch.brickinventoryapp.management.ui.viewmodel.Jobstart
import ch.brickinventoryapp.management.ui.viewmodel.MonitoringViewModel
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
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
}
