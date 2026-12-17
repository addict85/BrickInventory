package ch.brickinventoryapp.finances.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.device.ChartPeriodStore
import ch.brickinventoryapp.dataapi.finances.FinancesRepository
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.finances.ui.FinanceUiState
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.ChartPeriod
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.viewmodel.AreaContext
import ch.brickinventoryapp.state.ui.viewmodel.FilterChoice
import ch.brickinventoryapp.state.ui.viewmodel.Messages
import ch.brickinventoryapp.state.ui.viewmodel.Requests
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.logoutSequence
import ch.brickinventoryapp.uistate.Load
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * The finance tab: rows from the valuations, every other number from the server. A failed refresh stays visible
 * next to the stored numbers, which then name their time, because a silent stale number looks current.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
public class FinanceViewModel @Inject constructor(
    area: AreaContext,
    private val changes: StockReconciliation,
    private val finances: FinancesRepository,
    private val wanted: SavedStateHandle,
    private val periods: ChartPeriodStore,
) : ViewModel(), FilterChoice by area.filter, FinanceActions {
    private val session: Session = area.session
    private val filter: FilterChoice = area.filter
    private val messages: Messages = area.messages

    public val state: StateFlow<AppUiState> = session.state

    init {
        logoutSequence(session) { reset() }
    }

    private val categories = wanted.getStateFlow(CATEGORIES, ArrayList<String>())
    private val period = wanted.getStateFlow(PERIOD, storedPeriod())

    private fun storedPeriod(): String = periods.chartPeriod()?.takeIf { it in PERIODS } ?: DEFAULT_PERIOD
    private val account = filter.accountFlow(ScopeFilter.View.FINANCE)

    /** „Try again“ and pull-to-refresh, for the valuation and for the overview. */
    private val againValuation = Requests()
    private val againOverview = Requests()

    /** The server computes from the stock: a change in the store makes rows and overview stale. */
    private val valuationDue: Flow<Any> = merge(flowOf(Unit), changes.inventoryChanged(), againValuation)
    private val overviewDue: Flow<Any> = merge(flowOf(Unit), changes.inventoryChanged(), againOverview)

    private data class Valuations(
        val valuation: ValuationView? = null,
        val parts: PartsValuationView? = null,
        val figures: FiguresValuationView? = null,
        val valuationLoad: Load<Unit> = Load.Loads,
        val extrasLoad: Load<Unit> = Load.Data(Unit),
    )

    /** [fresh]: fetched in this session; otherwise [view] is the stored snapshot. */
    private data class Overview(val view: FinanceOverviewView? = null, val load: Load<Unit> = Load.Loads, val fresh: Boolean = false)

    /**
     * The three valuations for one scope. Own scope: the store's rows, the refresh only
     * fills them; selected accounts: what the server answered, held only here.
     */
    private fun valuations(accounts: AccountSelection?): Flow<Valuations> = channelFlow {
        val loads = MutableStateFlow<Pair<Load<Unit>, Load<Unit>>>(Load.Loads to Load.Data(Unit))
        val fetched = MutableStateFlow(Valuations())
        launch {
            valuationDue.collectLatest {
                loads.value = Load.Loads to Load.Data(Unit)
                val v = fetchValuation(accounts, fetched)
                val valuationLoad = loadOf(v)
                loads.value = valuationLoad to Load.Data(Unit)
                // The account's currency comes with the valuation; the session remembers it for the next start.
                if (v is Outcome.Success) currentValuation(accounts, fetched.value)?.let { session.currencyAdopted(it.currency) }
                val failed = fetchExtras(accounts, fetched).filterIsInstance<Outcome.Failure>().firstOrNull()
                loads.value = valuationLoad to (failed?.let(::loadError) ?: Load.Data(Unit))
            }
        }
        val values = if (accounts != null) {
            fetched
        } else {
            combine(
                finances.observeValuation(),
                finances.observePartsValuation(),
                finances.observeFiguresValuation()
            ) { v, p, f -> Valuations(v.single, p.single, f.single) }
        }
        combine(values, loads) { v, (vl, el) -> v.copy(valuationLoad = vl, extrasLoad = el) }.collect { send(it) }
    }

    private suspend fun fetchValuation(accounts: AccountSelection?, fetched: MutableStateFlow<Valuations>): Outcome<*> =
        if (accounts == null) {
            finances.refreshValuation()
        } else {
            finances.getValuation(accounts).also { r -> if (r is Outcome.Success) fetched.update { it.copy(valuation = r.data) } }
        }

    /** A failure stays a failure, also offline with a stored valuation: the screen shows both. */
    private fun loadOf(v: Outcome<*>): Load<Unit> = when (v) {
        is Outcome.Success -> Load.Data(Unit)
        is Outcome.Failure -> loadError(v).also { messages.show(messages.messageForSnackbar(v)) }
    }

    private suspend fun fetchExtras(accounts: AccountSelection?, fetched: MutableStateFlow<Valuations>): List<Outcome<*>> =
        if (accounts == null) {
            listOf(finances.refreshPartsValuation(), finances.refreshFiguresValuation())
        } else {
            listOf(
                finances.getPartsValuation(accounts).also { r ->
                    if (r is Outcome.Success) fetched.update { it.copy(parts = r.data) }
                },
                finances.getMinifigsValuation(accounts).also { r ->
                    if (r is Outcome.Success) fetched.update { it.copy(figures = r.data) }
                },
            )
        }

    private suspend fun currentValuation(accounts: AccountSelection?, fetched: Valuations): ValuationView? =
        if (accounts == null) finances.observeValuation().first().single else fetched.valuation

    private fun overview(accounts: AccountSelection?, period: String): Flow<Overview> = channelFlow {
        val load = MutableStateFlow<Pair<Load<Unit>, Boolean>>(Load.Loads to false)
        val fetched = MutableStateFlow<FinanceOverviewView?>(null)
        launch {
            overviewDue.collectLatest {
                load.update { Load.Loads to it.second }
                val r = if (accounts == null) {
                    finances.refreshOverview(ChartPeriod.from(period))
                } else {
                    finances.getOverview(ChartPeriod.from(period), accounts).also { if (it is Outcome.Success) fetched.value = it.data }
                }
                load.value = when (r) {
                    is Outcome.Success -> Load.Data(Unit) to true
                    is Outcome.Failure -> loadError(r) to false
                }
            }
        }
        val values = if (accounts != null) fetched else finances.observeOverview(ChartPeriod.from(period)).map { it.single }
        combine(values, load) { v, (l, fresh) -> Overview(v, l, fresh) }.collect { send(it) }
    }

    public val financeState: StateFlow<FinanceUiState> = combine(
        account.flatMapLatest { valuations(it) }.onStart { emit(Valuations()) },
        combine(account, period) { a, p -> a to p }.flatMapLatest { (a, p) -> overview(a, p) }.onStart { emit(Overview()) },
        period,
        categories,
    ) { v, o, p, c -> shown(v, o, p, c) }
        .stateIn(
            viewModelScope,
            WHILE_SHOWN,
            shown(
                Valuations(valuationLoad = Load.Data(Unit)),
                Overview(load = Load.Data(Unit)),
                period.value,
                categories.value
            )
        )

    private fun shown(v: Valuations, o: Overview, period: String, categories: List<String>) = FinanceUiState(
        valuation = v.valuation, partsValuation = v.parts, figsValuation = v.figures,
        valuationLoad = v.valuationLoad, extrasLoad = v.extrasLoad,
        overview = o.view, overviewLoad = o.load, overviewStored = o.view != null && !o.fresh,
        period = period, categories = categories.toSet(),
    )

    override fun loadValuation() {
        againValuation.request()
    }

    /** A new period is a new input; the same one again means „fetch anew“. */
    override fun loadOverview(period: String) {
        if (this.period.value == period) {
            againOverview.request()
        } else {
            wanted[PERIOD] = period
            periods.rememberChartPeriod(period)
        }
    }

    override fun toggleFinanceCategory(category: String) {
        wanted[CATEGORIES] = ArrayList(FinanceUiState(categories = categories.value.toSet()).withToggledCategory(category).categories)
    }

    override fun resetFinanceCategories() {
        wanted[CATEGORIES] = ArrayList<String>()
    }

    private fun reset() {
        wanted[CATEGORIES] = ArrayList<String>()
        // The period is a choice of this device, not of the account: it stays after signing out.
        wanted[PERIOD] = storedPeriod()
    }

    private companion object {
        const val CATEGORIES = "finanz_kategorien"
        const val PERIOD = "finanz_zeitraum"

        /** As on the web: a month shows movement without the single point a week often has. */
        val DEFAULT_PERIOD = ChartPeriod.DEFAULT.identifier
        val PERIODS = ChartPeriod.entries.map { it.identifier }.toSet()
    }
}
