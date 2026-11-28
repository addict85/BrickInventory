package ch.brickinventoryapp.catalog

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.catalog.ui.CatalogTarget
import ch.brickinventoryapp.catalog.ui.WantedRequest
import ch.brickinventoryapp.catalog.ui.viewmodel.CatalogViewModel
import ch.brickinventoryapp.catalog.ui.viewmodel.WantedTracking
import ch.brickinventoryapp.contract.CatalogSetDetailResponse
import ch.brickinventoryapp.contract.CatalogYearDistributionResponse
import ch.brickinventoryapp.contract.PriceAlertRequest
import ch.brickinventoryapp.contract.PriceAlertResponse
import ch.brickinventoryapp.contract.WantedItemReply
import ch.brickinventoryapp.contract.YearCount
import ch.brickinventoryapp.contract.testing.testCatalogSetDetail
import ch.brickinventoryapp.contract.testing.testCatalogSetDetailResponse
import ch.brickinventoryapp.contract.testing.testCatalogSetItem
import ch.brickinventoryapp.contract.testing.testCatalogSetsResponse
import ch.brickinventoryapp.contract.testing.testWantedItem
import ch.brickinventoryapp.contract.testing.testWantedItemReply
import ch.brickinventoryapp.contract.testing.testWantedListResponse
import ch.brickinventoryapp.data.testing.FakeApi
import ch.brickinventoryapp.data.testing.testCatalogRepository
import ch.brickinventoryapp.data.testing.text
import ch.brickinventoryapp.model.domain.AlarmDirection
import ch.brickinventoryapp.model.domain.CatalogSort
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.YearCountView
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.NumbersTexts
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.dataOrNull
import ch.brickinventoryapp.uistate.errorMessage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The CatalogViewModel run: API with no network, texts as resource numbers,
 * virtual time. The search debounce is thus checkable without waiting.
 *
 * Counter-checks:
 *   catalog-search-without-debounce  setCatalogQuery() loads right away → red "die Suche wartet …"
 *   catalog-page-twice          SparsePager.fetch() without the "already loading" check → red "a page is fetched only once …"
 *   catalog-filter-keeps-role   the pager's `started` without `scrollMemory.forgetNow` → red "a filter change …"
 *   catalog-wants-without-alarm       track() without setPriceAlarm → red "merken legt den Posten an …"
 *   catalog-alarm-wrong-direction track() always sends "below" → red "merken legt den Posten an …"
 *   catalog-wanted-item-unknown   wanted() doesn't compare the set number → red "das Detail kennt …"
 *   catalog-distribution-without-filter the year distribution without `themeId` → red "the year distribution …"
 *   catalog-detail-error-swallowed fetchDetail() doesn't put the error into the
 *                                  state → red "scheitert das Detail, steht der Grund …"
 *   catalog-does-not-load-on-observe  the state without the pages → red "whoever sees the catalog …"
 *   catalog-filter-not-saved    setCatalogTheme() without `saved[THEME]` → red "search and filters come back …"
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CatalogViewModelTest {

    private val tick = StandardTestDispatcher()
    private val fake = FakeApi()
    private lateinit var t: TestServices

    @Before fun setUp() {
        Dispatchers.setMain(tick)
        t = TestServices(fake.api, io = tick)
    }

    @After fun ab() {
        Dispatchers.resetMain()
    }

    private fun page(vararg numbers: String) =
        testCatalogSetsResponse(success = true, total = 120, sets = numbers.map { testCatalogSetItem(setNumber = it, name = "Set $it") })

    private fun catalogVm(saved: SavedStateHandle = SavedStateHandle()) =
        CatalogViewModel(testCatalogRepository(fake.api), t.messages, NumbersTexts, WantedTracking(t.wantedList(), t.alerts()), t.scrollMemory, saved)

    /** As the screen: the list only runs while someone observes the state. */
    private fun TestScope.shown(vm: CatalogViewModel) = backgroundScope.launch { vm.state.collect {} }

    private fun withVm(block: suspend TestScope.(CatalogViewModel) -> Unit) = runTest(tick) {
        val vm = catalogVm()
        try {
            block(vm)
        } finally {
            vm.viewModelScope.cancel()
        }
    }

    @Test
    fun `search and filters come back after a process death`() = runTest(tick) {
        fake.responses["getCatalogSets"] = page("10294-1")
        val saved = SavedStateHandle()
        val first = catalogVm(saved)
        first.setCatalogQuery("burg")
        first.setCatalogTheme(158)
        first.setCatalogYear(2021)
        first.setCatalogSort(CatalogSort.NAME)
        advanceUntilIdle()
        first.viewModelScope.cancel()

        val again = catalogVm(saved.afterProcessDeath())
        val s = again.state.value
        assertEquals(listOf("burg", 158, 2021, CatalogSort.NAME), listOf(s.query, s.themeId, s.year, s.sort))
        again.viewModelScope.cancel()
    }

    /** The search text of the list fetches, in order. */
    private fun searched() = synchronized(fake.arguments) {
        fake.arguments.filter { it.first == "getCatalogSets" }.map { it.second.first() }
    }

    @Test
    fun `the search waits until typing rests and then loads once`() = withVm { vm ->
        fake.responses["getCatalogSets"] = page("10294-1")
        shown(vm)
        advanceUntilIdle()
        assertEquals("the unfiltered list on entering", listOf<Any?>(null), searched())
        vm.setCatalogQuery("t")
        advanceTimeBy(200)
        vm.setCatalogQuery("ti")
        advanceTimeBy(200)
        vm.setCatalogQuery("tit")
        advanceTimeBy(349)
        assertEquals("no fetch while typing", listOf<Any?>(null), searched())
        advanceUntilIdle()
        assertEquals(listOf<Any?>(null, "tit"), searched())
        assertEquals(listOf("10294-1"), vm.state.value.loadedPages[1]?.map { it.setNumber })
        assertEquals(120, vm.state.value.total)
    }

    @Test
    fun `a page is fetched only once, even if it becomes visible several times`() = withVm { vm ->
        fake.responses["getCatalogSets"] = page("1-1")
        shown(vm)
        advanceUntilIdle()
        vm.ensureCatalogPage(2)
        vm.ensureCatalogPage(2)
        advanceUntilIdle()
        vm.ensureCatalogPage(2)
        advanceUntilIdle()
        assertEquals("page 1 on entering, page 2 once", 2, fake.callsOf("getCatalogSets"))
        assertTrue(vm.state.value.loadedPages.containsKey(2))
        assertTrue(vm.state.value.loadingPages.isEmpty())
    }

    @Test
    fun `a filter change starts at the top and forgets the loaded pages`() = withVm { vm ->
        fake.responses["getCatalogSets"] = page("1-1")
        shown(vm)
        advanceUntilIdle()
        vm.ensureCatalogPage(2)
        advanceUntilIdle()
        // The view writes its position into ScrollMemory, the one source for every tab.
        t.scrollMemory.track(CatalogTarget.Catalog.rollKey, 40, 12)
        assertEquals(setOf(1, 2), vm.state.value.loadedPages.keys)

        fake.responses["getCatalogSets"] = page("2-1")
        vm.setCatalogTheme(158)
        advanceUntilIdle()
        assertEquals(0 to 0, t.scrollMemory.read(CatalogTarget.Catalog.rollKey))
        assertEquals(setOf(1), vm.state.value.loadedPages.keys)
        assertEquals(listOf("2-1"), vm.state.value.loadedPages[1]?.map { it.setNumber })
    }

    @Test
    fun `an error is in the state, a missing detail too`() = withVm { vm ->
        fake.codes["getCatalogSets"] = 500
        shown(vm)
        advanceUntilIdle()
        assertEquals(Message.Resource(R.string.err_server, listOf(500)), vm.state.value.fetch.errorMessage)
        assertNull("without a loaded list no second message", t.messages.text)

        fake.responses["getCatalogSetDetail"] = testCatalogSetDetailResponse(success = false)
        vm.loadCatalogDetail("99999-1")
        advanceUntilIdle()
        assertEquals(Message.Resource(R.string.err_set_not_found), vm.state.value.detail.errorMessage)
        assertNull("the screen shows the error itself", t.messages.text)
    }

    @Test
    fun `if the detail fails, the reason is in the state and a second attempt loads it`() = withVm { vm ->
        fake.codes["getCatalogSetDetail"] = 503
        shown(vm)
        vm.loadCatalogDetail("10305-1")
        advanceUntilIdle()
        assertEquals("without a reason the spinner would stay",
            Load.Failure(ErrorClass.SERVER, Message.Resource(R.string.err_server, listOf(503))), vm.state.value.detail)

        fake.codes.remove("getCatalogSetDetail")
        fake.responses["getCatalogSetDetail"] = CatalogSetDetailResponse(success = true,
            set = testCatalogSetDetail(setNumber = "10305-1", name = "Lion Knights' Castle"))
        vm.loadCatalogDetail("10305-1")
        advanceUntilIdle()
        assertEquals("the new attempt clears the old error", "10305-1", vm.state.value.detail.dataOrNull()?.setNumber)
    }

    @Test
    fun `whoever sees the catalog loads it, returning does not load again`() = withVm { vm ->
        fake.responses["getCatalogSets"] = page("10294-1")
        val first = shown(vm)
        advanceUntilIdle()
        assertEquals(setOf(1), vm.state.value.loadedPages.keys)
        first.cancel()
        advanceUntilIdle()
        backgroundScope.launch { vm.state.collect {} }
        advanceUntilIdle()
        assertEquals("the list is there, a second fetch would only be load", 1, searched().size)
    }

    /** The years only exist on the server; fetched with the same filters as the list. */
    @Test
    fun `the year distribution comes from the server, with the list's filters`() = withVm { vm ->
        fake.responses["getCatalogSets"] = page("10294-1")
        fake.responses["getCatalogYearDistribution"] = CatalogYearDistributionResponse(
            success = true, years = listOf(YearCount(year = 1999, n = 4), YearCount(year = null, n = 2), YearCount(year = 2024, n = 7)))
        shown(vm)
        vm.setCatalogSort(CatalogSort.YEAR_DESCENDING)
        vm.setCatalogTheme(158)
        advanceUntilIdle()
        val fetches = synchronized(fake.arguments) { fake.arguments.filter { it.first == "getCatalogYearDistribution" } }
        assertEquals(listOf<Any?>(null, 158, "year_desc"), fetches.last().second)
        assertEquals("vintages without a year drop out, as in the web app",
            listOf(YearCountView(1999, 4), YearCountView(2024, 7)), vm.state.value.yearDistribution)
    }

    @Test
    fun `remembering creates the item, sets the alert in the chosen direction and reports`() = withVm { vm ->
        fake.responses["createWantedItem"] = WantedItemReply(success = true, wasNew = true,
            item = testWantedItem(setNumber = "10305-1", condition = Condition.USED))
        fake.responses["setPriceAlarm"] = PriceAlertResponse(success = true)
        vm.track(WantedRequest("10305-1", Condition.USED, AlarmDirection.OVER, "120", account = null))
        advanceUntilIdle()
        val alarm = synchronized(fake.arguments) { fake.arguments.single { it.first == "setPriceAlarm" }.second }
        assertEquals("10305-1", alarm[0])
        assertEquals(PriceAlertRequest(direction = AlarmDirection.OVER, threshold = 120.0, condition = Condition.USED), alarm[1])
        assertEquals(Message.Resource(R.string.wanted_added), t.messages.message.value)
    }

    @Test
    fun `remembering without a threshold sets no alert`() = withVm { vm ->
        fake.responses["createWantedItem"] = testWantedItemReply(success = true, wasNew = false)
        vm.track(WantedRequest("10305-1", Condition.NEW, AlarmDirection.BELOW, "", account = null))
        advanceUntilIdle()
        assertEquals(0, fake.callsOf("setPriceAlarm"))
        assertEquals(Message.Resource(R.string.wanted_already), t.messages.message.value)
    }

    @Test
    fun `the detail knows the wishlist item from the store, another set does not`() = withVm { vm ->
        fake.responses["getWantedList"] = testWantedListResponse(success = true,
            item = listOf(testWantedItem(setNumber = "10305-1", condition = Condition.NEW)))
        fake.responses["getCatalogSetDetail"] = CatalogSetDetailResponse(success = true, set = testCatalogSetDetail(setNumber = "10305-1"))
        vm.loadCatalogDetail("10305-1")
        advanceUntilIdle()
        assertEquals("the detail fetches the watchlist into the store", 1, fake.callsOf("getWantedList"))
        assertEquals("10305-1", vm.wanted("10305-1").first()?.setNumber)
        assertNull(vm.wanted("75192-1").first())
    }
}

/** What a recreated ViewModel finds after a process death: only the values saved in the handle. */
private fun SavedStateHandle.afterProcessDeath() = SavedStateHandle(keys().associateWith { get<Any?>(it) })
