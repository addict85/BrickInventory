package ch.brickinventoryapp.management

import ch.brickinventoryapp.data.message.MessageQueue
import ch.brickinventoryapp.dataapi.device.DevicesSettings
import ch.brickinventoryapp.dataapi.device.PreviewStore
import ch.brickinventoryapp.dataapi.device.PrewarmNetwork
import ch.brickinventoryapp.management.ui.viewmodel.PrewarmViewModel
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
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The warm-up networks are stored one by one, and the preview store can be looked at and cleared.
 *
 * Counter-checks (measured red as patches locally with fakes):
 *   A  clearStore() doesn't clear the preview store
 *                                  → red „the preview store can be viewed and cleared“
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PrewarmViewModelTest {

    private class Store : DevicesSettings {
        val alarm = MutableStateFlow(false)
        val networks = PrewarmNetwork.entries.associateWith { MutableStateFlow(it == PrewarmNetwork.WIFI) }
        override val alarmMessagesEnabled: Flow<Boolean> = alarm
        override suspend fun setAlarmMessages(on: Boolean) { alarm.value = on }
        override fun warmUpAllowed(network: PrewarmNetwork): Flow<Boolean> = networks.getValue(network)
        override suspend fun warmUpSet(network: PrewarmNetwork, allowed: Boolean) { networks.getValue(network).value = allowed }
    }

    private val store = Store()
    private val channel = MessageQueue()
    private val preview = object : PreviewStore {
        var bytes = 500L
        override fun occupied() = bytes
        override fun clearAll() { bytes = 0 }
    }
    private lateinit var vm: PrewarmViewModel
    private lateinit var collector: Job

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        vm = PrewarmViewModel(store, channel, preview)
        collector = CoroutineScope(Dispatchers.Main).launch {
            launch { vm.prewarm.collect {} }
        }
    }

    @After
    fun tearDown() {
        collector.cancel()
        Dispatchers.resetMain()
    }

    @Test
    fun `the networks can be set individually`() {
        assertEquals(PrewarmViewModel.WARM_UP_DEFAULT, vm.prewarm.value)
        vm.prewarm(PrewarmNetwork.ROAMING, true)
        vm.prewarm(PrewarmNetwork.WIFI, false)
        assertEquals(
            mapOf(PrewarmNetwork.WIFI to false, PrewarmNetwork.MOBILE to false, PrewarmNetwork.ROAMING to true),
            vm.prewarm.value
        )
    }

    @Test
    fun `the preview store can be viewed and cleared`() {
        assertTrue("the occupied store shows no bytes", vm.storeBytes.value > 0)
        vm.clearStore()
        assertEquals(0L, vm.storeBytes.value)
        assertEquals(0L, preview.occupied())
        assertEquals(Message.Resource(R.string.monitoring_cache_saved), channel.message.value)
    }
}
