package ch.brickinventoryapp.parts.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.account.AccountView
import ch.brickinventoryapp.dataapi.parts.MinifigsRepository
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.FigureEntry
import ch.brickinventoryapp.model.domain.FigureOrder
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.parts.ui.MinifigsUiState
import ch.brickinventoryapp.parts.ui.PartsSessionUiState
import ch.brickinventoryapp.parts.ui.SetItemFlow
import ch.brickinventoryapp.parts.ui.SetItemUiState
import ch.brickinventoryapp.parts.ui.figuresState
import ch.brickinventoryapp.parts.ui.partsSession
import ch.brickinventoryapp.parts.ui.twoLists
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.session.Session
import ch.brickinventoryapp.state.ui.viewmodel.AreaContext
import ch.brickinventoryapp.state.ui.viewmodel.DeletionMark
import ch.brickinventoryapp.state.ui.viewmodel.Fetched
import ch.brickinventoryapp.state.ui.viewmodel.FilterChoice
import ch.brickinventoryapp.state.ui.viewmodel.Messages
import ch.brickinventoryapp.state.ui.viewmodel.Requests
import ch.brickinventoryapp.state.ui.viewmodel.Revalidated
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.afterPause
import ch.brickinventoryapp.state.ui.viewmodel.fetchedOn
import ch.brickinventoryapp.state.ui.viewmodel.logoutSequence
import ch.brickinventoryapp.state.ui.viewmodel.revalidated
import ch.brickinventoryapp.state.ui.viewmodel.servers
import ch.brickinventoryapp.uistate.ListView
import ch.brickinventoryapp.uistate.Load
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject

/**
 * The figures tab: list, search, entering and editing manual figures, plus the
 * dialog "which sets is this figure in". Search and view live in the
 * [SavedStateHandle], the account filter does not.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
public class MinifigsViewModel @Inject constructor(
    area: AreaContext,
    private val changes: StockReconciliation,
    private val figures: MinifigsRepository,
    private val accountView: AccountView,
    private val wanted: SavedStateHandle,
) : ViewModel(), FilterChoice by area.filter, FiguresActions, WithSetItem {
    private val session: Session = area.session
    private val filter: FilterChoice = area.filter
    private val messages: Messages = area.messages

    internal val sessionValues: StateFlow<PartsSessionUiState> =
        session.state.map(::partsSession).stateIn(viewModelScope, SharingStarted.Eagerly, partsSession(session.state.value))

    init {
        logoutSequence(session) { reset() }
    }

    private val account = filter.accountFlow(ScopeFilter.View.MINIFIGS)
    private val accountNow get() = filter.accountFor(ScopeFilter.View.MINIFIGS)
    private val search = wanted.getStateFlow(F_SEARCH, "")
    private val view = wanted.getStateFlow(F_VIEW, ListView.CARDS)
    private val order = wanted.getStateFlow(F_ORDER, FigureOrder.DEFAULT)

    /** „Try again“ for the list; for the key figures. */
    private val again = Requests()
    private val againMetrics = Requests()

    private val queries = combine(search.afterPause(SEARCH_PAUSE_MS), account) { q, a -> q to a }

    private fun query(q: String, a: AccountSelection?) = a?.let { AccountView.MinifigsQuery(it, q.ifBlank { null }) }

    // Only fetch an empty store on showing: it keeps itself current afterward. Over selected
    // accounts only the server splits the list, each query is its own fetch.
    private val listing = queries.revalidated(
        source = { (q, a) ->
            twoLists(
                query(q, a)?.let { accountView.figureList.observe(it) } ?: figures.observeMinifigs(q),
            query(q, a)?.let { accountView.manualMinifigs.observe(it) } ?: figures.observeManualMinifigs(q)
            )
        },
        refresh = { (q, a) ->
            val accounts = query(q, a)
            when {
                accounts != null -> accountView.figureList.refresh(accounts).let { r ->
                    if (r is Outcome.Failure) r else accountView.manualMinifigs.refresh(accounts)
                }
                pulled.getAndSet(false) || figures.observeMinifigs().first().state == null -> figures.refreshMinifigs()
                else -> Outcome.Success(Unit)
            }
        },
        on = merge(session.servers(), again),
        report = { messages.show(messages.messageForSnackbar(it)) },
        refreshOf = { (q, a) -> query(q, a) },
    )

    /** Set by [loadMinifigs]: the next refresh fills the store even though it holds the figures. */
    private val pulled = AtomicBoolean(false)

    // The key figures show the whole stock, so typing does not recount them; the stock changes them.
    private val metrics = account.flatMapLatest { a ->
        val start = if (a != null) flowOf(Unit) else emptyFlow()
        fetchedOn(merge(session.servers(), changes.minifigsChanged(), againMetrics, again, start)) { figures.getMinifigStats(a) }
    }

    /** A manual figure that is only deleted once the snackbar ends without „Rückgängig“. */
    public data class ReservedMinifig(val figNumber: String, val owner: Int?, val name: String)

    public val delete: DeletionMark<ReservedMinifig> = DeletionMark<ReservedMinifig>(viewModelScope) { v ->
        val r = figures.deleteMinifig(v.figNumber, v.owner)
        if (r is Outcome.Failure) messages.show(messages.messageForSnackbar(r))
    }

    /** The list in the chosen order, without the figure pending deletion. */
    private fun shown(st: MinifigsUiState, o: FigureOrder, v: ReservedMinifig?): MinifigsUiState {
        val sorted = st.copy(minifigs = o.sort(st.minifigs), order = o)
        return if (v == null) {
            sorted
        } else {
            sorted.copy(
                manualFigs = sorted.manualFigs?.filterNot {
            it.figNumber == v.figNumber && (v.owner == null || it.userId == v.owner)
                }
            )
        }
    }

    public val minifigsState: StateFlow<MinifigsUiState> = combine(
        figuresState(
            search,
            view,
            listing.onStart { emit(Revalidated(Local(emptyList(), null), Load.Loads)) },
            metrics.onStart { emit(Fetched(null, Load.Data(Unit))) }
        ),
        order,
        delete.value,
        ::shown,
    ).stateIn(viewModelScope, WHILE_SHOWN, MinifigsUiState(minifigsQuery = search.value, minifigsView = view.value, order = order.value))

    private val inSets = SetItemFlow(
        viewModelScope,
        ItemKind.FIG,
        query = { number, _ -> figures.getSetsWithMinifig(number, accountNow) },
        afterHeader = filter::loadLocationStock
    )
    override val setItemState: StateFlow<SetItemUiState> = inSets.uiState

    override fun loadMinifigs(debounce: Boolean) {
        pulled.set(true)
        again.request()
    }
    override fun retryMetrics() { againMetrics.request() }

    override fun setMinifigsQuery(q: String) { wanted[F_SEARCH] = q }
    override fun setMinifigsView(value: ListView) { wanted[F_VIEW] = value }

    override fun addMinifig(entry: FigureEntry) {
        val e = entry
        viewModelScope.launch {
            when (
                val r = figures.addMinifig(
                    e.number.trim(),
                    e.blNumber,
                    e.quantity,
                    e.unitPrice,
                                          e.condition,
                    e.owner,
                                          e.storageLocation?.trim()?.takeIf { it.isNotEmpty() }
                )
            ) {
                is Outcome.Success -> messages.show(entryMessage(messages, r.data.created, r.data.number, r.data.priceFromState))
                is Outcome.Failure -> messages.show(messages.messageForSnackbar(r))
            }
        }
    }

    override fun updateMinifig(
        figNumber: String,
        quantity: Int,
        unitPrice: Money?,
        blFigNumber: String?,
                      condition: Condition?,
        owner: Int?
    ): Unit =
        applyChangeTo(messages, messages.text(R.string.vm_saved)) {
            figures.updateMinifig(figNumber, quantity, unitPrice, blFigNumber, condition, owner)
        }

    override fun minifigDeleteReserve(figNumber: String, owner: Int?, name: String): Unit =
        delete.reserve(ReservedMinifig(figNumber, owner, name))

    override fun setMinifigsOrder(value: FigureOrder) {
        wanted[F_ORDER] = value
    }

    override fun deleteMinifig(figNumber: String, owner: Int?): Unit =
        applyChangeTo(messages, messages.text(R.string.vm_minifig_deleted)) {
            figures.deleteMinifig(figNumber, owner)
        }

    override fun openSetItem(number: String, colorId: Int): Unit = inSets.open(number, colorId)

    override fun closeSetItem(): Unit = inSets.shutDown()

    override fun setPartLocation(number: String, color: Int, location: String): Unit = Unit

    private fun reset() {
        inSets.shutDown()
        wanted[F_SEARCH] = ""
        wanted[F_VIEW] = ListView.CARDS
        wanted[F_ORDER] = FigureOrder.DEFAULT
    }

    private companion object {
        const val F_SEARCH = "figuren_suche"
        const val F_VIEW = "figuren_ansicht"
        const val F_ORDER = "figuren_ordnung"
        const val SEARCH_PAUSE_MS = 350L
    }
}
