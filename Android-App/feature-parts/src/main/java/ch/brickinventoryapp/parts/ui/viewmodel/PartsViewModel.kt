package ch.brickinventoryapp.parts.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.account.AccountView
import ch.brickinventoryapp.dataapi.parts.PartsRepository
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.data.SparePartChoice
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.CategoryChoice
import ch.brickinventoryapp.model.domain.ColorPicker
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PartEntry
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.parts.ui.PartsExtras
import ch.brickinventoryapp.parts.ui.PartsFilter
import ch.brickinventoryapp.parts.ui.PartsSessionUiState
import ch.brickinventoryapp.parts.ui.PartsUiState
import ch.brickinventoryapp.parts.ui.SetItemFlow
import ch.brickinventoryapp.parts.ui.SetItemUiState
import ch.brickinventoryapp.parts.ui.partsSession
import ch.brickinventoryapp.parts.ui.partsState
import ch.brickinventoryapp.parts.ui.twoLists
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.Session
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
import ch.brickinventoryapp.state.ui.viewmodel.pendingInput
import ch.brickinventoryapp.state.ui.viewmodel.revalidated
import ch.brickinventoryapp.state.ui.viewmodel.servers
import ch.brickinventoryapp.uistate.ListView
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.Returned
import ch.brickinventoryapp.uistate.ScrollMemory
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import javax.inject.Inject

/**
 * The parts tab: list, filter, manual parts and „in which sets“. The [PartsFilter] survives process death in
 * the [SavedStateHandle]; account and storage location are view state and stay in memory.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
public class PartsViewModel @Inject constructor(
    area: AreaContext,
    private val changes: StockReconciliation,
    private val scrollMemory: ScrollMemory,
    private val repo: PartsRepository,
    private val accountView: AccountView,
    private val wanted: SavedStateHandle,
) : ViewModel(), FilterChoice by area.filter, PartsActions, WithSetItem {
    private val session: Session = area.session
    private val filter: FilterChoice = area.filter
    private val messages: Messages = area.messages
    private val writes = area.writes

    internal val state: StateFlow<PartsSessionUiState> =
        session.state.map(::partsSession).stateIn(viewModelScope, WHILE_SHOWN, partsSession(session.state.value))

    private val filterValue = wanted.getStateFlow<PartsFilter?>(F_FILTER, null).map { it ?: PartsFilter() }
    private val account = filter.accountFlow(ScopeFilter.View.PARTS)
    private val storage = filter.storageFlow(ScopeFilter.View.PARTS)
    private val partsAccount get() = filter.accountFor(ScopeFilter.View.PARTS)

    /** „Try again“ for the list; for the side fetches. */
    private val again = Requests()
    private val refetchExtras = Requests()

    /** What the lists ask: the filter without the order (that only sorts), the search after the pause. */
    private data class PartsQuery(val filter: PartsFilter, val accounts: AccountSelection?, val storage: String?) {
        /**
         * Account and storage location split the quantities, "In Sets" counts the table: only
         * the server computes that (account view). Otherwise the store applies.
         */
        val parts: AccountView.PartsQuery? get() = if (accounts == null && storage == null && filter.view != ListView.TABLE) {
            null
        } else {
            AccountView.PartsQuery(
                accounts,
                filter.search.ifBlank { null },
                filter.color,
                filter.category,
                filter.spare,
                filter.view == ListView.TABLE,
                storage
            )
        }
        val manual: AccountView.ManualQuery? get() = if (accounts == null && storage == null) {
            null
        } else {
            AccountView.ManualQuery(accounts, filter.search.ifBlank { null }, storage)
        }
    }

    private val queries = combine(filterValue.map { it.search }.afterPause(SEARCH_PAUSE_MS), filterValue, account, storage) { q, f, a, st ->
        PartsQuery(f.copy(search = q, order = PartsFilter.Order.COLOR), a, st)
    }.distinctUntilChanged()

    // Whoever shows the tab or a single item gets the list; the store keeps it current afterwards.
    private val listing = queries.revalidated(
        source = { q ->
            twoLists(
                q.parts?.let { accountView.partList.observe(it) } ?: repo.observeParts(
                    q.filter.search, q.filter.color,
                    q.filter.category, q.filter.spare
                ),
                q.manual?.let { accountView.manualParts.observe(it) } ?: repo.observeManualParts(q.filter.search)
            )
        },
        refresh = ::refreshParts,
        on = merge(session.servers(), again),
        report = { messages.show(messages.messageForSnackbar(it)) },
        refreshOf = { q -> q.takeIf { it.parts != null } },
    )

    /** Fill every source the state shows; the table alone leaves the manual ones in the store. */
    private suspend fun refreshParts(q: PartsQuery): Outcome<Unit> {
        val list = q.parts ?: return repo.refreshParts()
        val r = accountView.partList.refresh(list)
        if (r is Outcome.Failure) return r
        return q.manual?.let { accountView.manualParts.refresh(it) } ?: repo.refreshManualParts()
    }

    // The server computes the key figures from the stock; the two filter lists come from two
    // addresses (PartsApi.getPartsFilterColors) and carry counts per account.
    private val extras = account.flatMapLatest { a ->
        // A selected account is a new question to the server; one's own scope waits for the address.
        val due = merge(session.servers(), refetchExtras, if (a != null) flowOf(Unit) else emptyFlow())
        // The key figures come with every list fetch as well; the filter lists only on showing and „again“.
        combine(
            fetchedOn(merge(due, again, changes.partsChanged())) { repo.getPartsStats(a) },
            fetchedOn(due) { repo.getPartsFilterColors(a) },
            fetchedOn(due) { repo.getPartsCategories(a) },
            fetchedOn(merge(session.servers(), refetchExtras)) { repo.getBrickColors() },
            ::PartsExtras
        )
    }

    /** A manual part that is only deleted once the snackbar ends without „Rückgängig“. */
    public data class MarkedPart(val partNumber: String, val colorId: Int, val owner: Int?, val name: String)

    // Shared with the detail page's own ViewModel: it marks, the tab below shows „Rückgängig“.
    public val delete: DeletionMark<MarkedPart> = area.deletions.mark(DELETE_KEY, viewModelScope) { v ->
        val r = repo.deletePart(v.partNumber, v.colorId, v.owner)
        if (r is Outcome.Failure) messages.show(messages.messageForSnackbar(r))
    }

    private fun withoutReserved(st: PartsUiState, v: MarkedPart?): PartsUiState =
        if (v == null) {
            st
        } else {
            st.copy(
                manualParts = st.manualParts?.filterNot {
                    it.partNumber == v.partNumber && it.colorId == v.colorId && (v.owner == null || it.userId == v.owner)
                }
            )
        }

    public val partsState: StateFlow<PartsUiState> = combine(
        partsState(
            filterValue,
            listing.onStart { emit(Revalidated(Local(emptyList(), null), Load.Loading)) },
            extras.onStart { emit(PartsExtras(none(), none(), none(), none())) },
            area.compute,
        ),
        delete.value,
        ::withoutReserved,
    ).stateIn(viewModelScope, WHILE_SHOWN, PartsUiState(filter = wanted.get<PartsFilter>(F_FILTER) ?: PartsFilter()))

    private val inSets = SetItemFlow(
        viewModelScope,
        ItemKind.PART,
        query = { number, color -> repo.getSetsWithPart(number, color, partsAccount) },
        afterHeader = filter::loadLocationStock
    )
    override val setItemState: StateFlow<SetItemUiState> = inSets.uiState

    // Debounced like the price alert: whoever types "Kiste 3" should not leave five half locations in the supply.
    private val storageInput = pendingInput(writes)

    // ── List and filter ─────────────────────────────────────────────────────

    override fun loadParts(): Unit = again.request()
    public fun loadPartsFilters(): Unit = refetchExtras.request()
    override fun loadPartsColors() { refetchExtras.request() }
    override fun retryExtras() { refetchExtras.request() }

    /**
     * Set a new filter. A click is a finished wish; only typing in the search waits (the
     * queries). A new filter — not only a new order or view — points the scroll position elsewhere.
     */
    private fun filter(change: (PartsFilter) -> PartsFilter) {
        val old = wanted.get<PartsFilter>(F_FILTER) ?: PartsFilter()
        val newValue = change(old)
        if (old == newValue) return
        if (newValue.copy(view = old.view, order = old.order) != old) scrollMemory.forgetNow("parts")
        wanted[F_FILTER] = newValue
    }
    override fun setPartsQuery(q: String): Unit = filter { it.copy(search = q) }
    override fun setPartsSpare(value: SparePartChoice): Unit = filter { it.copy(spare = value) }
    override fun setPartsView(value: ListView): Unit = filter { it.copy(view = value) }
    override fun setPartsOrder(value: PartsFilter.Order): Unit = filter { it.copy(order = value) }
    override fun setPartsColorFilter(value: ColorPicker): Unit = filter { it.copy(color = value) }
    override fun setPartsCategoryFilter(value: CategoryChoice): Unit = filter { it.copy(category = value) }

    // ── Entering and editing ──────────────────────────────────────────────────

    private val _returned = MutableStateFlow<Returned<PartEntry>?>(null)
    internal val returned: StateFlow<Returned<PartEntry>?> = _returned.asStateFlow()

    override fun returnedTaken() {
        _returned.value = null
    }

    override fun addPart(entry: PartEntry) {
        val e = entry
        writes.launch {
            when (
                val r = repo.addPart(
                    e.number.trim(), e.colorId, e.colorName, e.colorHex, e.quantity,
                    e.unitPrice, e.condition, e.owner,
                    e.storageLocation?.trim()?.takeIf { it.isNotEmpty() }
                )
            ) {
                is Outcome.Success -> messages.show(entryMessage(messages, r.data.created, r.data.number, r.data.priceFromState))
                is Outcome.Failure -> {
                    val reason = messages.messageForSnackbar(r)
                    messages.show(reason)
                    _returned.value = Returned(entry, reason)
                }
            }
        }
    }

    override fun updatePart(
        partNumber: String,
        colorId: Int,
        quantity: Int,
        unitPrice: Money?,
        condition: Condition?,
        owner: Int?
    ): Unit =
        applyChangeTo(writes, messages, messages.text(R.string.vm_saved)) {
            repo.updatePart(partNumber, colorId, quantity, unitPrice, condition, owner)
        }

    override fun markPartForDeletion(partNumber: String, colorId: Int, owner: Int?, name: String): Unit =
        delete.mark(MarkedPart(partNumber, colorId, owner, name))

    /**
     * Change a manual part's color. The color is part of the key
     * and the detail view's route — [onDone] opens it with the new one.
     */
    override fun setPartColor(
        partNumber: String,
        colorId: Int,
        newColor: Int,
        colorName: String?,
        colorHex: String?,
        owner: Int?,
        onDone: (Int) -> Unit
    ) {
        if (newColor == colorId) return
        applyChangeTo(writes, messages, messages.text(R.string.vm_saved), after = { onDone(newColor) }) {
            repo.setPartColor(partNumber, colorId, newColor, colorName, colorHex, owner)
        }
    }

    // ── "Which sets is this in?" ────────────────────────────────────────

    override fun openSetItem(number: String, colorId: Int): Unit = inSets.open(number, colorId)

    override fun closeSetItem(): Unit = inSets.shutDown()

    override fun setPartLocation(number: String, color: Int, location: String) {
        storageInput.set(number to color) {
            when (val r = repo.setPartStorage(number, color, location)) {
                is Outcome.Success -> inSets.withLocation(r.data)
                is Outcome.Failure -> messages.show(messages.messageForSnackbar(r))
            }
        }
    }

    private companion object {
        const val F_FILTER = "teile_filter"
        const val DELETE_KEY = "manual-part"
        const val SEARCH_PAUSE_MS = 350L
        fun <T> none() = Fetched<T>(null, Load.Data(Unit))
    }
}
