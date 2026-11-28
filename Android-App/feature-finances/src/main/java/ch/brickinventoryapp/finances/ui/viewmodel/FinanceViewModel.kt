package ch.brickinventoryapp.finances.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.finances.FinancesRepository
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.finances.ui.FinanceUiState
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.ProfitView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.ValueHistoryView
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.session.AppUiState
import ch.brickinventoryapp.session.Session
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
 * The finance tab: valuation of sets, parts and figures, profit and
 * loss, portfolio history.
 *
 * One's own scope comes from the store and shows at once; selected accounts only the server
 * splits. Row kinds and period live in the [SavedStateHandle] and are the inputs of the state.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
class FinanceViewModel @Inject constructor(
    area: AreaContext,
    private val changes: StockReconciliation,
    private val finances: FinancesRepository,
    private val wanted: SavedStateHandle,
) : ViewModel(), FilterChoice by area.filter, FinanceActions {
    private val session: Session = area.session
    private val filter: FilterChoice = area.filter
    private val messages: Messages = area.messages

    val state: StateFlow<AppUiState> = session.state

    init {
        logoutSequence(session) { reset() }
    }

    private val categories = wanted.getStateFlow(CATEGORIES, ArrayList<String>())
    private val period = wanted.getStateFlow(PERIOD, "week")
    private val account = filter.accountFlow(ScopeFilter.View.FINANCE)

    /** „Try again“ and pull-to-refresh, for the valuation and for the history. */
    private val againValuation = Requests()
    private val againHistory = Requests()

    /** The server computes the valuation from the stock: a change in the store makes it stale. */
    private val valuationDue: Flow<Any> = merge(flowOf(Unit), changes.inventoryChanged(), againValuation)

    private data class Valuations(
        val valuation: ValuationView? = null,
        val parts: PartsValuationView? = null,
        val figures: FiguresValuationView? = null,
        val pnl: ProfitView? = null,
        val valuationLoad: Load<Unit> = Load.Loads,
        val extrasLoad: Load<Unit> = Load.Data(Unit),
    )

    private data class History(val view: ValueHistoryView? = null, val load: Load<Unit> = Load.Loads)

    /**
     * The four parts of the valuation for one scope. Own scope: the store's rows, the refresh only
     * fills them; selected accounts: what the server answered, held only here.
     */
    private fun valuations(accounts: AccountSelection?): Flow<Valuations> = channelFlow {
        val loads = MutableStateFlow<Pair<Load<Unit>, Load<Unit>>>(Load.Loads to Load.Data(Unit))
        val fetched = MutableStateFlow(Valuations())
        launch {
            valuationDue.collectLatest {
                loads.value = Load.Loads to Load.Data(Unit)
                val v = fetchValuation(accounts, fetched)
                val valuationLoad = valuationLoad(v, accounts)
                loads.value = valuationLoad to Load.Data(Unit)
                // The account's currency comes with the valuation; the session remembers it for the next start.
                if (v is Outcome.Success) currentValuation(accounts, fetched.value)?.let { session.currencyAdopted(it.currency) }
                // Offline the store's extras stand in; only an error the store cannot cover is shown.
                val failed = fetchExtras(accounts, fetched).filterIsInstance<Outcome.Failure>().firstOrNull { !(it.transient && accounts == null) }
                loads.value = valuationLoad to (failed?.let(::loadError) ?: Load.Data(Unit))
            }
        }
        val values = if (accounts != null) fetched else combine(finances.observeValuation(), finances.observePartsValuation(),
            finances.observeFiguresValuation(), finances.observeProfit()) { v, p, f, g -> Valuations(v.single, p.single, f.single, g.single) }
        combine(values, loads) { v, (vl, el) -> v.copy(valuationLoad = vl, extrasLoad = el) }.collect { send(it) }
    }

    private suspend fun fetchValuation(accounts: AccountSelection?, fetched: MutableStateFlow<Valuations>): Outcome<*> =
        if (accounts == null) finances.refreshValuation()
        else finances.getValuation(accounts).also { r -> if (r is Outcome.Success) fetched.update { it.copy(valuation = r.data) } }

    /** Offline with a stored valuation is no error; anything else is, with a message. */
    private suspend fun valuationLoad(v: Outcome<*>, accounts: AccountSelection?): Load<Unit> = when (v) {
        is Outcome.Success -> Load.Data(Unit)
        is Outcome.Failure -> if (v.transient && accounts == null && finances.observeValuation().first().single != null) Load.Data(Unit)
            else loadError(v).also { messages.show(messages.messageForSnackbar(v)) }
    }

    private suspend fun fetchExtras(accounts: AccountSelection?, fetched: MutableStateFlow<Valuations>): List<Outcome<*>> =
        if (accounts == null) listOf(finances.refreshPartsValuation(), finances.refreshFiguresValuation(), finances.refreshProfit())
        else listOf(
            finances.getPartsValuation(accounts).also { r -> if (r is Outcome.Success) fetched.update { it.copy(parts = r.data) } },
            finances.getMinifigsValuation(accounts).also { r -> if (r is Outcome.Success) fetched.update { it.copy(figures = r.data) } },
            finances.getPnl(accounts).also { r -> if (r is Outcome.Success) fetched.update { it.copy(pnl = r.data) } },
        )

    private suspend fun currentValuation(accounts: AccountSelection?, fetched: Valuations): ValuationView? =
        if (accounts == null) finances.observeValuation().first().single else fetched.valuation

    private fun history(accounts: AccountSelection?, period: String): Flow<History> = channelFlow {
        val load = MutableStateFlow<Load<Unit>>(Load.Loads)
        val fetched = MutableStateFlow<ValueHistoryView?>(null)
        launch {
            merge(flowOf(Unit), againHistory).collectLatest {
                load.value = Load.Loads
                val r = if (accounts == null) finances.refreshHistory(period)
                else finances.getPortfolioHistory(period, accounts).also { if (it is Outcome.Success) fetched.value = it.data }
                val stored = accounts == null && finances.observeHistory(period).first().single != null
                load.value = when (r) {
                    is Outcome.Success -> Load.Data(Unit)
                    is Outcome.Failure -> if (r.transient && stored) Load.Data(Unit) else loadError(r)
                }
            }
        }
        val values = if (accounts != null) fetched else finances.observeHistory(period).map { it.single }
        combine(values, load) { v, l -> History(v, l) }.collect { send(it) }
    }

    val financeState: StateFlow<FinanceUiState> = combine(
        account.flatMapLatest { valuations(it) }.onStart { emit(Valuations()) },
        combine(account, period) { a, p -> a to p }.flatMapLatest { (a, p) -> history(a, p) }.onStart { emit(History()) },
        period, categories,
    ) { v, h, p, c -> shown(v, h, p, c) }
        .stateIn(viewModelScope, WHILE_SHOWN, shown(Valuations(valuationLoad = Load.Data(Unit)), History(load = Load.Data(Unit)),
            period.value, categories.value))

    private fun shown(v: Valuations, h: History, period: String, categories: List<String>) = FinanceUiState(
        valuation = v.valuation, partsValuation = v.parts, figsValuation = v.figures, pnl = v.pnl,
        valuationLoad = v.valuationLoad, extrasLoad = v.extrasLoad,
        history = h.load, historyPeriodChangePct = h.view?.changePercent, historyPoints = h.view?.points.orEmpty(),
        historyYAxis = h.view?.yAxis.orEmpty(), historyDays = h.view?.days.orEmpty(), historyCurrency = h.view?.currency,
        historyPeriod = period, categories = categories.toSet(),
    )

    override fun loadValuation() {
        againValuation.request()
    }

    /** Fetch the history for the chosen period anew. */
    fun loadPortfolioHistory() = againHistory.request()

    /** A new period is a new input; the same one again means „fetch anew“. */
    override fun loadPortfolioHistory(period: String) {
        if (this.period.value == period) againHistory.request() else wanted[PERIOD] = period
    }

    override fun toggleFinanceCategory(category: String) {
        wanted[CATEGORIES] = ArrayList(FinanceUiState(categories = categories.value.toSet()).withToggledCategory(category).categories)
    }

    override fun resetFinanceCategories() {
        wanted[CATEGORIES] = ArrayList<String>()
    }

    private fun reset() {
        wanted[CATEGORIES] = ArrayList<String>()
        wanted[PERIOD] = "week"
    }

    private companion object {
        const val CATEGORIES = "finanz_kategorien"
        const val PERIOD = "finanz_zeitraum"
    }
}
