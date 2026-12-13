package ch.brickinventoryapp.collection.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.collection.ui.PriceAlarmInput
import ch.brickinventoryapp.collection.ui.WantedItemDetailUiState
import ch.brickinventoryapp.collection.ui.WantedUiState
import ch.brickinventoryapp.dataapi.account.AccountView
import ch.brickinventoryapp.dataapi.alarm.AlarmInput
import ch.brickinventoryapp.dataapi.collection.AlarmRepository
import ch.brickinventoryapp.dataapi.collection.WantedRepository
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.AlarmDirection
import ch.brickinventoryapp.model.domain.CatalogSetView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.domain.WantedSort
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.session.AppUiState
import ch.brickinventoryapp.session.Session
import ch.brickinventoryapp.state.ui.viewmodel.AreaContext
import ch.brickinventoryapp.state.ui.viewmodel.FilterChoice
import ch.brickinventoryapp.state.ui.viewmodel.Messages
import ch.brickinventoryapp.state.ui.viewmodel.Requests
import ch.brickinventoryapp.state.ui.viewmodel.Revalidated
import ch.brickinventoryapp.state.ui.viewmodel.Texts
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.afterPause
import ch.brickinventoryapp.state.ui.viewmodel.logoutSequence
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.state.ui.viewmodel.revalidated
import ch.brickinventoryapp.uistate.Load
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Wishlist and item detail. How an item is created, taken over or filtered is the server's decision
 * (`src/wanted/wanted.ts`); search, condition and sorting live in the [SavedStateHandle].
 */
// List and item detail share filter and saved state; alarms and the scan lookup are what the detail offers.
@Suppress("LongParameterList")
@HiltViewModel
public class WantedListViewModel @Inject constructor(
    area: AreaContext,
    private val wantedList: WantedRepository,
    private val alerts: AlarmRepository,
    private val accountView: AccountView,
    private val detail: WantedItemDetail,
    private val lookup: ScanLookup,
    private val wanted: SavedStateHandle,
) : ViewModel(), FilterChoice by area.filter, WantedListActions {
    private val session: Session = area.session
    private val filter: FilterChoice = area.filter
    private val messages: Messages = area.messages

    public val state: StateFlow<AppUiState> = session.state

    init {
        logoutSequence(session) { reset() }
    }

    private val search = wanted.getStateFlow(SEARCH, "")
    private val condition = wanted.getStateFlow<String?>(STATE, null)
    private val sorting = wanted.getStateFlow<String?>(SORTING, null)
    private val account = filter.accountFlow(ScopeFilter.View.WANTED_LIST)

    /** „Try again“: the list anew from the server. */
    private val again = Requests()

    private val typed = combine(search, condition, sorting) { q, c, s ->
        WantedUiState(query = q, stateFilter = Condition.from(c), sorting = WantedSort.from(s))
    }

    /** The list asks with the typed search after the pause; over selected accounts the account view answers. */
    private val queries = combine(search.afterPause(SEARCH_PAUSE_MS), condition, sorting, account) { q, c, s, a ->
        WantedQuery(a, q.trim().ifBlank { null }, Condition.from(c), WantedSort.from(s))
    }

    private data class WantedQuery(val accounts: AccountSelection?, val search: String?, val condition: Condition?, val sort: WantedSort)

    /** Whoever shows the list gets it fresh; the source after that follows the store itself. */
    private val listing = queries.revalidated(
        source = { q ->
            q.accounts?.let { accountView.wantedList.observe(AccountView.RememberQuery(it, q.search, q.condition, q.sort)) }
            ?: wantedList.observeWanted(q.search, q.condition, q.sort)
        },
        refresh = { q ->
            q.accounts?.let { accountView.wantedList.refresh(AccountView.RememberQuery(it, q.search, q.condition, q.sort)) }
            ?: wantedList.refreshWanted()
        },
        on = again.onStart { emit(Unit) },
        report = { messages.show(messages.messageForSnackbar(it)?.let { m -> messages.text(R.string.vm_error, m) }) },
        refreshOf = { q -> q.takeIf { it.accounts != null } },
    )

    /** A wishlist item that is only deleted once the snackbar ends without „Rückgängig“. */
    public data class ReservedWantedItem(val setNumber: String, val condition: Condition, val owner: Int?, val name: String)

    private val _reserved = MutableStateFlow<ReservedWantedItem?>(null)
    public val marked: StateFlow<ReservedWantedItem?> = _reserved.asStateFlow()

    /**
     * The list shows only the source — the store, or, over selected accounts, the account view —,
     * including what was added or deleted offline, right away. The item pending deletion is missing from it.
     */
    public val wantedState: StateFlow<WantedUiState> =
        combine(typed, listing.onStart { emit(Revalidated(Local(emptyList(), null), Load.Loads)) }, _reserved, ::shown)
            .stateIn(
                viewModelScope,
                WHILE_SHOWN,
                WantedUiState(
                    query = search.value,
                    stateFilter = Condition.from(condition.value),
                sorting = WantedSort.from(sorting.value)
                )
            )

    private fun shown(st: WantedUiState, l: Revalidated<WantedItemView>, v: ReservedWantedItem?): WantedUiState {
        val listed = st.copy(
            wantedItem = if (l.local.state != null) l.local.list else emptyList(),
            fetch = l.fetch.let { f -> if (f is Load.Data) Load.Data(Unit, l.offlineState) else f },
            offlineStatus = l.offlineState
        )
        return if (v == null) {
            listed
        } else {
            listed.copy(wantedItem = listed.wantedItem.filterNot { it.setNumber == v.setNumber && it.condition == v.condition })
        }
    }

    private val _wantedItemDetailState = MutableStateFlow(WantedItemDetailUiState())
    public val wantedItemDetailState: StateFlow<WantedItemDetailUiState> = _wantedItemDetailState.asStateFlow()

    private val alarmInput = PriceAlarmInput(
        scope = viewModelScope,
        alerts = alerts,
        report = { messages.show(it) },
        describe = { messages.messageForSnackbar(it) },
        saved = { sn -> if (_wantedItemDetailState.value.setNumber == sn) loadPriceAlarms(sn) },
    )

    override fun loadWanted() {
        again.request()
    }

    override fun setWantedSearch(q: String) {
        wanted[SEARCH] = q
    }

    override fun setWantedState(condition: Condition?) {
        wanted[STATE] = condition?.identifier
    }

    override fun setWantedSorting(sorting: WantedSort) {
        wanted[SORTING] = sorting.identifier
    }

    override fun createWantedItem(setNumber: String, condition: Condition, owner: Int?) {
        val number = setNumber.trim()
        if (number.isBlank()) {
            messages.show(messages.text(R.string.wanted_need_number))
        return
        }
        viewModelScope.launch {
            messages.show(createWantedItem(wantedList, messages, number, condition, owner))
        }
    }

    override suspend fun suggestSets(text: String): List<CatalogSetView> = lookup.suggestions(text)

    override fun moveWantedItem(setNumber: String, condition: Condition, ofId: Int, toId: Int) {
        if (ofId == toId) return
        viewModelScope.launch {
            when (val r = wantedList.moveWantedItem(setNumber, condition, ofId, toId)) {
                is Outcome.Success -> {
                    messages.show(
                        messages.text(
                        if (r.data) R.string.wanted_already else R.string.vm_saved
                        )
                    )
                }
                is Outcome.Failure -> messages.show(messages.messageForSnackbar(r)?.let { messages.text(R.string.vm_error, it) })
            }
        }
    }

    /**
     * Delete with „Rückgängig“ as in the gallery: the item disappears right away, the
     * server learns of it only with [executeWantedItemDelete]. With it, threshold,
     * direction and "on the list since" would be lost. An earlier pending deletion is deleted first.
     */
    override fun deleteWantedItem(setNumber: String, condition: Condition, owner: Int?) {
        executeWantedItemDelete()
        // The shown list, not the raw one: without filters the item is only in the store.
        val name = wantedState.value.wantedItem
            .firstOrNull { it.setNumber == setNumber && it.condition == condition }?.name ?: setNumber
        _reserved.value = ReservedWantedItem(setNumber, condition, owner, name)
    }

    /** The item pending deletion remains; it was in the source the whole time. */
    public fun wantedItemUndo(only: ReservedWantedItem? = null) {
        if (_reserved.value == null || (only != null && _reserved.value != only)) return
        _reserved.value = null
    }

    /** [only]: only this item — a superseded snackbar does not carry out the next one. */
    public fun executeWantedItemDelete(only: ReservedWantedItem? = null) {
        val v = _reserved.value ?: return
        if (only != null && v != only) return
        _reserved.value = null
        viewModelScope.launch {
            when (val r = wantedList.deleteWantedItem(v.setNumber, v.condition, v.owner)) {
                // „genommen“ was already in the snackbar with „Rückgängig“; the store no longer has it.
                is Outcome.Success -> Unit
                is Outcome.Failure -> messages.show(messages.messageForSnackbar(r)?.let { messages.text(R.string.vm_error, it) })
            }
        }
    }

    /** The wishlist item becomes a possession; the server decides what happens to the entry and the alert. */
    override fun adoptWantedItem(
        setNumber: String,
        condition: Condition,
        owner: Int?,
        count: Int,
        purchasePriceRaw: String,
        recordedAs: Condition?,
        storageLocation: String?,
    ) {
        viewModelScope.launch {
            val price = AlarmInput.number(purchasePriceRaw)
            when (
                val r = wantedList.adoptWantedItem(
                    setNumber,
                    condition,
                    count,
                    price,
                                                   recordedAs,
                    owner,
                                                   storageLocation?.trim()?.takeIf { it.isNotEmpty() }
                )
            ) {
                is Outcome.Success -> {
                    messages.show(
                        messages.text(
                        if (r.data) {
                            R.string.wanted_taken_existing
                        } else {
                            R.string.wanted_taken
                        }
                        )
                    )
                }
                is Outcome.Failure -> messages.show(messages.messageForSnackbar(r)?.let { messages.text(R.string.vm_error, it) })
            }
        }
    }

    /** Catalog data, prices and history of a wishlist item — each on its own; what fails is in `fetch`, the rest shows. */
    override fun wantedItemDetailOf(setNumber: String): StateFlow<WantedItemDetailUiState> =
        wantedItemDetailState.refreshingOn(flowOf(Unit)) { loadWantedItemDetail(setNumber) }
            .stateIn(viewModelScope, WHILE_SHOWN, wantedItemDetailState.value)

    override fun loadWantedItemDetail(setNumber: String) {
        viewModelScope.launch {
            _wantedItemDetailState.value = WantedItemDetailUiState(setNumber = setNumber, fetch = Load.Loads)
            if (wantedState.value.wantedItem.isEmpty()) loadWanted()
            loadPriceAlarms(setNumber)
            detail.load(setNumber, _wantedItemDetailState)
        }
    }

    public fun loadPriceAlarms(setNumber: String) {
        viewModelScope.launch {
            alerts.refreshAlerts()
            val list = alerts.observeAlerts(setNumber).first().list
            _wantedItemDetailState.update { if (it.setNumber == setNumber) it.copy(priceAlarms = list) else it }
        }
    }

    override fun setPriceAlert(setNumber: String, direction: AlarmDirection, raw: String, condition: Condition): Unit =
        alarmInput.set(setNumber, direction, raw, condition)

    private fun reset() {
        wanted[SEARCH] = ""
        wanted[STATE] = null
        wanted[SORTING] = null
        _reserved.value = null
        _wantedItemDetailState.value = WantedItemDetailUiState()
    }

    private companion object {
        const val SEARCH = "merkliste_suche"
        const val STATE = "merkliste_zustand"
        const val SORTING = "merkliste_sortierung"
        const val SEARCH_PAUSE_MS = 350L
    }
}

/**
 * Create a wishlist item and report what became of it. Shared with
 * capture: a scan out of the wishlist also creates one.
 */
internal suspend fun createWantedItem(
    wantedList: WantedRepository,
    texts: Texts,
    setNumber: String,
    condition: Condition,
    owner: Int?,
): String? = when (val r = wantedList.createWantedItem(setNumber, condition, owner)) {
    is Outcome.Success -> texts.text(if (r.data) R.string.wanted_added else R.string.wanted_already)
    is Outcome.Failure -> texts.messageForSnackbar(r)?.let { texts.text(R.string.vm_error, it) }
}
