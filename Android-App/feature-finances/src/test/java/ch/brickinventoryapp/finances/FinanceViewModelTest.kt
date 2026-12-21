package ch.brickinventoryapp.finances

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.dataremote.testing.InMemoryChartPeriod
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.finances.ui.viewmodel.FinanceViewModel
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.loading
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

/**
 * The finance ViewModel, run against a PathServer without network.
 *
 * Counter-checks (measured 28.10.2026, kotlinc against FinanceViewModel.kt):
 *   A  in toggleFinanceCategory() the writing to the SavedStateHandle
 *      removed → red “row kinds and period survive …”
 *   B  in init the collecting of `changes.inventoryChanged()` removed → red “a change
 *      to the store's stock reloads the valuation”
 *   C  in afterFilter() the condition reversed for FINANCE → red “the
 *      tab's account filter travels along …”
 *   D  in zuruecksetzen() the clearing of the state removed → red “after
 *      signing out nothing is left”
 *   finances-load-without-history  only the valuation loaded when observed → red “whoever
 *      sees the finances loads valuation and overview …”
 *   finances-overview-error-swallowed  a failed refresh with a stored overview counts as loaded →
 *      red “a failed refresh shows the stored overview …”
 *   finances-overview-stored-unmarked  overviewStored always false → red “a failed refresh shows …”
 *
 *   loadOverview() without rememberChartPeriod → red “the chosen period comes back …” (seen red)
 *   DEFAULT_PERIOD back to "max" → red “without a choice the chart shows a month” (seen red)
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   finances-logout-keeps-valuation  the valuation not following the store's sign-out
 *       → red “after sign-out no valuation is left”
 *   finances-without-store  the valuation does not follow the store; a stock change does not reload it
 *       → red “a change of the stock in the store reloads the valuation”
 */
@OptIn(ExperimentalCoroutinesApi::class)
class FinanceViewModelTest {

    private companion object {
        const val OVERVIEW = """{"success":true,"as_of":"2026-10-29T08:00:00.000Z","currency":"CHF","prices_oldest_at":null,
            "cards":{"cost_basis":1500.0,"market_value":1712.4,"pnl_amount":212.4,"pnl_percent":14.2,"total_paid":1680.0,
                "total_market_value":1712.4,"cost_partial":true,"value_partial":false},
            "positions":{"total":3,"valued":2,"without_market_price":1,"without_purchase_price":0,"estimated_purchase_prices":0,
                "foreign_currency_purchases":0},
            "excluded":{"without_market_price_cost":180.0,"without_purchase_price_value":0.0},
            "sections":{"sets":{"purchase":1680.0,"value":1712.4},"parts":{"purchase":0.0,"value":0.0},"figs":{"purchase":0.0,"value":0.0}},
            "price_range":null,"chart":{"period":"max","resolution":"day","enough_history":false,"points":[],"x_ticks":[],
                "y_ticks":[],"reference_line":null,"change":null}}"""
    }

    private lateinit var paths: PathServer
    private val periods = InMemoryChartPeriod()
    private lateinit var t: TestServices

    private fun vm(wanted: SavedStateHandle = SavedStateHandle()) =
        t.track(FinanceViewModel(t.area(), t.changes, t.finances(), wanted, periods))

    /** As the screen does: the state only runs while someone observes it. */
    private fun FinanceViewModel.shown() = also { CoroutineScope(Dispatchers.Main).launch { financeState.collect {} } }

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        paths = PathServer(
            "/api/v2/finance/valuation" to """{"success":true,"currency":"CHF","sets":[
                {"set_number":"75192-1","name":"Falke"}]}""",
            "/api/v2/finance/overview" to OVERVIEW,
            // Fully via DTO: if the parsing throws, Retrofit passes the error on via
            // Dispatchers.Default, and the test no longer runs in lockstep.
            "/api/v2/finance/parts-valuation" to """{"success":true,"total_value":"0.00","parts":[]}""",
            "/api/v2/finance/minifigs-valuation" to """{"success":true,"total_value":"0.00","figs":[]}""",
        )
        t = TestServices(paths.onTick(), io = Dispatchers.Main)
    }

    @After
    fun tearDown() {
        t.cleanUp()
        Dispatchers.resetMain()
        paths.server.shutdown()
    }

    @Test
    fun `row kinds and period survive a process death`() {
        val wanted = SavedStateHandle()
        val first = vm(wanted).shown()
        first.toggleFinanceCategory("parts")
        first.loadOverview("year")
        assertTrue("overview loaded", !first.financeState.value.overviewLoad.loading)

        val newValue = vm(wanted).financeState.value
        assertEquals(setOf("parts"), newValue.categories)
        assertEquals("year", newValue.period)
    }

    @Test
    fun `the chart starts on a month, a chosen period comes back on the next visit`() {
        val first = vm().shown()
        assertEquals("without a choice the chart shows a month", "month", first.financeState.value.period)
        first.loadOverview("year")
        // A new visit: a new ViewModel without saved state, on the same device.
        assertEquals("the chosen period comes back on the next visit", "year", vm().financeState.value.period)
    }

    @Test
    fun `whoever sees the finances loads valuation and overview, the valuation once`() {
        val vm = vm()
        assertTrue("without observers nothing is fetched", paths.requestsTo("/finance/").isEmpty())
        val view = CoroutineScope(Dispatchers.Main).launch { vm.financeState.collect {} }
        view.cancel()
        CoroutineScope(Dispatchers.Main).launch { vm.financeState.collect {} }.cancel()
        assertEquals(1, paths.requestsTo("/finance/valuation").size)
        assertTrue("the overview comes along", paths.requestsTo("/finance/overview").isNotEmpty())
        assertTrue("a month first, as on the web", paths.requestsTo("/finance/overview").first().contains("period=month"))
    }

    @Test
    fun `a change of the stock in the store reloads the valuation`() {
        paths.responses["/api/v2/sets"] = """{"success":true,"total":1,"sets":[{"set_number":"75192-1","name":"Falke"}]}"""
        val vm = vm().shown()
        val before = paths.requestsTo("/finance/valuation").size
        // A different area fetches the sets into the store; the valuation follows it.
        runBlocking { t.sets().refreshSets() }
        assertEquals("fetched again", before + 1, paths.requestsTo("/finance/valuation").size)
        assertEquals("75192-1", vm.financeState.value.valuation?.sets?.single()?.setNumber)
        assertEquals("the account's currency applies to the whole app", CurrencyCode.CHF, t.session.state.value.currency)
    }

    @Test
    fun `the tab's account filter travels along and reloads valuation and overview`() {
        val vm = vm().shown()
        paths.requests.clear()
        vm.setScope(ScopeFilter.View.FINANCE, "own")
        assertTrue(
            "both fetches",
            paths.requestsTo("/finance/valuation").isNotEmpty() && paths.requestsTo("/finance/overview").isNotEmpty()
        )
        assertTrue(paths.requestsTo("/finance/valuation").single().contains("accounts=own"))
        assertTrue(paths.requestsTo("/finance/overview").single().contains("accounts=own"))

        // The filter of a DIFFERENT view loads nothing here.
        assertTrue("valuation complete", paths.requestsTo("/finance/minifigs-valuation").isNotEmpty())
        val before = paths.requests.size
        vm.setScope(ScopeFilter.View.GALLERY, "own")
        assertEquals(before, paths.requests.size)
    }

    @Test
    fun `the overview shows the server's numbers as they come`() {
        val o = vm().shown().financeState.value
        assertEquals(Money.from(1712.4), o.overview?.cards?.marketValue)
        assertEquals(Money.from(212.4), o.overview?.cards?.pnlAmount)
        assertEquals(false, o.overviewStored)
        assertEquals(Load.Data(Unit), o.overviewLoad)
    }

    @Test
    fun `a failed refresh shows the stored overview with its time and the error`() {
        vm().shown()
        paths.codes["/api/v2/finance/overview"] = 500
        paths.codes["/api/v2/finance/valuation"] = 500
        val o = vm().shown().financeState.value
        assertEquals("the stored numbers stay", Money.from(1712.4), o.overview?.cards?.marketValue)
        assertTrue("from when they are", o.overviewStored)
        assertEquals(Instant.parse("2026-10-29T08:00:00Z"), o.overview?.asOf)
        assertTrue("the error is shown, not swallowed", o.overviewLoad is Load.Failure)
        assertTrue("also for the valuation", o.valuationLoad is Load.Failure)
        assertEquals("75192-1", o.valuation?.sets?.single()?.setNumber)
    }

    // The chosen row kinds go with the ViewModel itself (SessionScopeTest); the valuation comes from the store.
    @Test
    fun `after sign-out no valuation is left`() {
        val vm = vm().shown()
        assertTrue("valuation loaded", vm.financeState.value.valuation != null)
        t.signOut()
        assertNull(vm.financeState.value.valuation)
    }
}
