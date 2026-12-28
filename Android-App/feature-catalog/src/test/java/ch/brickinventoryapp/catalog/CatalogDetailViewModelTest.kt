package ch.brickinventoryapp.catalog

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.catalog.ui.viewmodel.CatalogDetailViewModel
import ch.brickinventoryapp.catalog.ui.viewmodel.WantedTracking
import ch.brickinventoryapp.contract.CatalogSetDetailResponse
import ch.brickinventoryapp.contract.testing.testCatalogSetDetail
import ch.brickinventoryapp.contract.testing.testCatalogSetDetailResponse
import ch.brickinventoryapp.contract.testing.testWantedItem
import ch.brickinventoryapp.contract.testing.testWantedListResponse
import ch.brickinventoryapp.datacollection.testing.testCatalogRepository
import ch.brickinventoryapp.dataremote.testing.FakeApi
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.dataOrNull
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The catalog detail's own ViewModel: the route names the set, observing fetches it, nothing
 * fetches before that, a failure stays in the state and „Try again“ fetches anew. Robolectric: the typed
 * route is read from the SavedStateHandle through a Bundle.
 *
 * Counter-checks (JUnit locally, each measured red once):
 *   detail-fetches-eagerly    `detail` with SharingStarted.Eagerly → red „nothing is fetched before someone observes“
 *   detail-error-swallowed    fetched() emits Loading on failure → red „without a reason the spinner would stay“
 *   detail-retry-ignored      merge() without `again` → red „the new attempt clears the old error“
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class CatalogDetailViewModelTest {

    private val tick = StandardTestDispatcher()
    private val fake = FakeApi()
    private lateinit var t: TestServices

    @Before fun setUp() {
        Dispatchers.setMain(tick)
        t = TestServices(fake.api, io = tick)
    }

    @After fun tearDown() {
        Dispatchers.resetMain()
    }

    /** What the navigation puts into the handle for CatalogTarget.CatalogDetail(setNumber). */
    private fun detailVm(setNumber: String) = CatalogDetailViewModel(
        testCatalogRepository(fake.api),
        WantedTracking(t.wantedList(), t.alerts()),
        SavedStateHandle(mapOf("setNumber" to setNumber, "add" to false)),
    )

    private fun TestScope.shown(vm: CatalogDetailViewModel) = backgroundScope.launch { vm.detail.collect {} }

    private fun withVm(setNumber: String, block: suspend TestScope.(CatalogDetailViewModel) -> Unit) = runTest(tick) {
        val vm = detailVm(setNumber)
        try {
            block(vm)
        } finally {
            vm.viewModelScope.cancel()
        }
    }

    /** Virtual time first; the repository may answer on another thread under Robolectric, so wait briefly for it. */
    private fun TestScope.settle(vm: CatalogDetailViewModel) {
        repeat(SETTLE_TRIES) {
            advanceUntilIdle()
            if (vm.detail.value !is Load.Loading) return
            Thread.sleep(SETTLE_PAUSE_MS)
        }
    }

    private fun detailResponse(setNumber: String) =
        CatalogSetDetailResponse(success = true, set = testCatalogSetDetail(setNumber = setNumber))

    @Test
    fun `observing fetches the route's set, nothing before`() = withVm("10305-1") { vm ->
        fake.responses["getCatalogSetDetail"] = detailResponse("10305-1")
        runCurrent()
        assertEquals("nothing is fetched before someone observes", 0, fake.callsOf("getCatalogSetDetail"))
        shown(vm)
        settle(vm)
        assertEquals("10305-1", vm.detail.value.dataOrNull()?.setNumber)
        assertEquals(1, fake.callsOf("getCatalogSetDetail"))
    }

    @Test
    fun `a failure stays in the state and a second attempt loads it`() = withVm("10305-1") { vm ->
        fake.codes["getCatalogSetDetail"] = 503
        shown(vm)
        settle(vm)
        assertEquals(
            "without a reason the spinner would stay",
            Load.Failure(ErrorClass.SERVER, Message.Resource(R.string.err_server, listOf(503))),
            vm.detail.value
        )
        assertNull("the screen shows the error itself", t.messages.message.value)

        fake.codes.remove("getCatalogSetDetail")
        fake.responses["getCatalogSetDetail"] = detailResponse("10305-1")
        vm.retry()
        advanceUntilIdle()
        settle(vm)
        assertEquals("the new attempt clears the old error", "10305-1", vm.detail.value.dataOrNull()?.setNumber)
    }

    @Test
    fun `a set the server does not know is a failure with its own reason`() = withVm("99999-1") { vm ->
        fake.responses["getCatalogSetDetail"] = testCatalogSetDetailResponse(success = false)
        shown(vm)
        settle(vm)
        assertEquals(Message.Resource(R.string.err_set_not_found), (vm.detail.value as Load.Failure).message)
    }

    @Test
    fun `adding shows the set as owned at once`() = withVm("10305-1") { vm ->
        fake.responses["getCatalogSetDetail"] = detailResponse("10305-1")
        shown(vm)
        settle(vm)
        vm.markCaptured(2)
        advanceUntilIdle()
        val shownDetail = vm.detail.value.dataOrNull()
        assertEquals(true to 2, shownDetail?.owned to shownDetail?.ownedQuantity)
    }

    @Test
    fun `the detail knows the wishlist item from the store, another set does not`() = runTest(tick) {
        fake.responses["getWantedList"] = testWantedListResponse(
            success = true,
            item = listOf(testWantedItem(setNumber = "10305-1", condition = Condition.NEW))
        )
        fake.responses["getCatalogSetDetail"] = detailResponse("10305-1")
        val mine = detailVm("10305-1")
        val other = detailVm("75192-1")
        backgroundScope.launch { mine.wanted.collect {} }
        backgroundScope.launch { other.wanted.collect {} }
        shown(mine)
        settle(mine)
        assertEquals("the detail fetches the watchlist into the store", "10305-1", mine.wanted.value?.setNumber)
        assertNull("another set's item is not this one's", other.wanted.value)
        mine.viewModelScope.cancel()
        other.viewModelScope.cancel()
    }

    private companion object {
        const val SETTLE_TRIES = 100
        const val SETTLE_PAUSE_MS = 20L
    }
}
