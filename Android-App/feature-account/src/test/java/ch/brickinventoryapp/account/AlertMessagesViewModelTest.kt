package ch.brickinventoryapp.account

import ch.brickinventoryapp.account.ui.viewmodel.AlertMessagesViewModel
import ch.brickinventoryapp.data.message.MessageQueue
import ch.brickinventoryapp.dataapi.device.AlarmPlanner
import ch.brickinventoryapp.dataapi.device.DevicesSettings
import ch.brickinventoryapp.dataapi.device.PrewarmNetwork
import ch.brickinventoryapp.dataremote.testing.text
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

/**
 * The alert switch writes via the ViewModel: the wish
 * is stored, the alert scheduled, and a scheduling failure comes
 * with class and message into the notification channel.
 *
 * Counter-checks (measured red as patches locally with fakes):
 *   device-alarm-not-scheduled  alarmMessages() doesn't schedule
 *                                  → red „the switch saves and schedules“
 *   A  the scheduling error doesn't go into the channel
 *                                  → red „a failure when scheduling is reported“
 */
@OptIn(ExperimentalCoroutinesApi::class)
class AlertMessagesViewModelTest {

    private class Store : DevicesSettings {
        val alarm = MutableStateFlow(false)
        override val alarmMessagesEnabled: Flow<Boolean> = alarm
        override suspend fun setAlarmMessages(on: Boolean) { alarm.value = on }
        override fun warmUpAllowed(network: PrewarmNetwork): Flow<Boolean> = alarm
        override suspend fun warmUpSet(network: PrewarmNetwork, allowed: Boolean) = Unit
    }

    private class Planner : AlarmPlanner {
        val jobs = mutableListOf<Boolean>()
        var error: Throwable? = null
        override suspend fun schedule(on: Boolean): Throwable? {
            jobs += on
            return error
        }
    }

    private val store = Store()
    private val planner = Planner()
    private val channel = MessageQueue()
    private lateinit var vm: AlertMessagesViewModel
    private lateinit var collector: Job

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        vm = AlertMessagesViewModel(store, planner, channel)
        collector = CoroutineScope(Dispatchers.Main).launch {
            launch { vm.alarmMessagesEnabled.collect {} }
        }
    }

    @After
    fun tearDown() {
        collector.cancel()
        Dispatchers.resetMain()
    }

    @Test
    fun `the switch saves and schedules`() {
        vm.alarmMessages(true)
        assertEquals(true, vm.alarmMessagesEnabled.value)
        vm.alarmMessages(false)
        assertEquals(false, vm.alarmMessagesEnabled.value)
        assertEquals(listOf(true, false), planner.jobs)
        assertNull("no message without a failure", channel.text)
    }

    @Test
    fun `a failure when scheduling is reported`() {
        planner.error = IllegalStateException("WorkManager is missing")
        vm.alarmMessages(true)
        assertEquals("the wish counts anyway", true, vm.alarmMessagesEnabled.value)
        assertEquals(
            Message.Resource(R.string.alert_schedule_failed, listOf("IllegalStateException: WorkManager is missing")),
            channel.message.value
        )
    }
}
