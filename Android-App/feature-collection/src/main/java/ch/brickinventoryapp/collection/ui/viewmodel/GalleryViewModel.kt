package ch.brickinventoryapp.collection.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.collection.ui.GalleryFilters
import ch.brickinventoryapp.collection.ui.GalleryUiState
import ch.brickinventoryapp.collection.ui.TilePrice
import ch.brickinventoryapp.collection.ui.galleryState
import ch.brickinventoryapp.collection.ui.tilePrices
import ch.brickinventoryapp.dataapi.account.AccountView
import ch.brickinventoryapp.dataapi.collection.SetsRepository
import ch.brickinventoryapp.dataapi.finances.FinancesRepository
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.SetSort
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.session.AppUiState
import ch.brickinventoryapp.session.Session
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
import ch.brickinventoryapp.state.ui.viewmodel.servers
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.ScrollMemory
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject

/**
 * The set collection: list, filters, key figures.
 *
 * Search, theme and sorting live in the [SavedStateHandle] and are the inputs, with account and
 * storage filter; the source is the store, or, over selected accounts, the account view.
 * [galleryState] builds the screen's state from them.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@Suppress("LongParameterList", "TooManyFunctions") // One ViewModel per screen; splitting it is still open.
@HiltViewModel
class GalleryViewModel @Inject constructor(
    private val session: Session,
    private val filter: FilterChoice,
    private val messages: Messages,
    private val changes: StockReconciliation,
    private val scrollMemory: ScrollMemory,
    private val sets: SetsRepository,
    private val accountView: AccountView,
    private val finances: FinancesRepository,
    private val wanted: SavedStateHandle,
) : ViewModel(), FilterChoice by filter {

    val state: StateFlow<AppUiState> = session.state

    init {
        logoutSequence(session) { reset() }
    }

    private val search = wanted.getStateFlow(SEARCH, "")
    private val theme = wanted.getStateFlow(THEME, "")
    private val sorting = wanted.getStateFlow(SORTING, SetSort.DEFAULT.identifier)
    private val account = filter.accountFlow(ScopeFilter.View.GALLERY)
    private val storage = filter.storageFlow(ScopeFilter.View.GALLERY)

    /** Pull-to-refresh: list, key figures and prices anew. */
    private val again = Requests()

    /** Set by [loadSets]: the next refresh fills the store even though it already holds the gallery. */
    private val pulled = AtomicBoolean(false)

    private val filters = combine(search, theme, sorting) { q, th, s -> GalleryFilters(q, th, SetSort.from(s)) }

    /** What the list asks: the typed search after the pause, plus account and storage filter. */
    private val queries = combine(search.afterPause(SEARCH_PAUSE_MS), theme, sorting, account, storage) { q, th, s, a, st ->
        AccountView.SetsQuery(a, q.ifBlank { null }, th.ifBlank { null }, SetSort.from(s), st)
    }

    // The store is filled unfiltered and filters itself: a new filter only asks the store again.
    // Over selected accounts only the server computes the quantities, each query is its own fetch.
    // On showing, an empty store is filled; afterwards writes keep it current, pull-to-refresh renews it.
    private val listing = queries.revalidated(
        source = { q -> if (q.accounts != null) accountView.gallery.observe(q) else sets.observeSets(q.search, q.theme, q.storageLocation, q.sort) },
        refresh = { q ->
            when {
                q.accounts != null -> accountView.gallery.refresh(q)
                pulled.getAndSet(false) || sets.observeSets().first().state == null -> sets.refreshSets()
                else -> Outcome.Success(Unit)
            }
        },
        on = merge(session.servers(), again),
        report = { messages.show(messages.messageForSnackbar(it)) },
        refreshOf = { q -> q.takeIf { it.accounts != null } },
    )

    /** The server computes the key figures from the stock: a change in the store makes them stale. */
    private val figuresDue = merge(session.servers(), changes.inventoryChanged(), again)

    private val stats: Flow<MetricsView?> = account.flatMapLatest { a ->
        if (a == null) finances.observeStats().map { it.single }.refreshingOn(figuresDue) { finances.refreshStats() }
        // A failure stays silent: the figures are a nice-to-have, the list carries the tab's error.
        else figuresDue.onStart { emit(Unit) }.mapLatest {
            when (val r = finances.getStats(a)) {
                is Outcome.Success -> r.data
                is Outcome.Failure -> null
            }
        }
    }

    /**
     * Price and P&L for the tiles. If the fetch fails, the old values remain and the tile falls
     * back to the purchase price; the tab's error comes from the list, not from this addition.
     */
    private val tilePrices: Flow<Map<String, TilePrice>> = account.flatMapLatest { a ->
        if (a == null) finances.observeProfit().map { tilePrices(it.single?.sets.orEmpty()) }.refreshingOn(figuresDue) { finances.refreshProfit() }
        else figuresDue.onStart { emit(Unit) }.mapNotNull {
            when (val r = finances.getPnl(a)) {
                is Outcome.Success -> tilePrices(r.data.sets)
                is Outcome.Failure -> null
            }
        }
    }

    /** A deleted set that can still be brought back — the snackbar's „Rückgängig“. */
    data class ReservedDelete(val setNumber: String, val name: String, val set: SetView? = null)

    private val _reserved = MutableStateFlow<ReservedDelete?>(null)
    val marked: StateFlow<ReservedDelete?> = _reserved.asStateFlow()

    /**
     * The gallery without the set pending deletion: the store keeps it until the
     * server deletion completes, and „Rückgängig“ brings it back this way without a reload.
     */
    val galleryState: StateFlow<GalleryUiState> =
        combine(galleryState(filters, listing.onStart { emit(Revalidated(Local(emptyList(), null), Load.Loads)) }, stats.onStart { emit(null) }),
            _reserved, ::withoutReserved)
            .stateIn(viewModelScope, WHILE_SHOWN, GalleryUiState(galleryQuery = search.value, galleryTheme = theme.value,
                gallerySort = SetSort.from(sorting.value)))

    // The key figures likewise: next to two tiles there would otherwise still be „3 Sets“.
    private fun withoutReserved(st: GalleryUiState, v: ReservedDelete?): GalleryUiState =
        if (v == null) st else st.copy(sets = st.sets.filterNot { it.setNumber == v.setNumber },
            stats = st.stats?.let { k -> v.set?.let { withoutSet(k, it) } ?: k })

    /** Market price and P&L per set; its own flow because it arrives after the list. */
    val prices: StateFlow<Map<String, TilePrice>> = tilePrices.stateIn(viewModelScope, WHILE_SHOWN, emptyMap())

    /** The list, key figures and prices anew; the store shows what it has meanwhile. */
    fun loadSets() {
        pulled.set(true)
        again.request()
    }

    fun setGalleryQuery(q: String) {
        scrollMemory.forgetNow(SCROLL)
        wanted[SEARCH] = q
    }

    fun setGalleryTheme(theme: String) {
        scrollMemory.forgetNow(SCROLL)
        wanted[THEME] = theme
    }

    fun setGallerySort(sort: SetSort) {
        scrollMemory.forgetNow(SCROLL)
        wanted[SORTING] = sort.identifier
    }

    /**
     * Pull-to-refresh: list, key figures and the filter lists. If their
     * single fetch at startup had failed, account and storage filters would otherwise be missing until the
     * next start.
     */
    fun refresh() {
        loadSets()
        viewModelScope.launch {
            filter.loadMembers()
            filter.fetchStorageLocations()
        }
    }

    /**
     * Delete with „Rückgängig“: the tile disappears right away, the server learns
     * of it only with [executeDelete] — a confirmation prompt alone did not protect against
     * deleting the wrong set. A still-pending earlier deletion is carried out first.
     */
    fun markForDeletion(setNumber: String, name: String) {
        executeDelete()
        val set = galleryState.value.sets.firstOrNull { it.setNumber == setNumber }
        _reserved.value = ReservedDelete(setNumber, name, set)
    }

    /**
     * The set pending deletion remains; it was in the store the whole time.
     * [only]: only this one — the snackbar of a superseded deletion does not bring back the next one.
     */
    fun undo(only: ReservedDelete? = null) {
        val v = _reserved.value ?: return
        if (only != null && v != only) return
        _reserved.value = null
    }

    /**
     * [only]: only this one. When the snackbar of a superseded deletion ends, it must not
     * carry out the new one — otherwise it would be deleted without „Rückgängig“.
     */
    fun executeDelete(only: ReservedDelete? = null) {
        val v = _reserved.value ?: return
        if (only != null && v != only) return
        _reserved.value = null
        deleteSet(v.setNumber, successReport = false)
    }

    /** [successReport] off, when „gelöscht“ was already in the snackbar together with „Rückgängig“. */
    fun deleteSet(setNumber: String, successReport: Boolean = true) {
        viewModelScope.launch {
            val (deleted, sentence) = setDelete(sets, messages, setNumber)
            if (!deleted || successReport) messages.show(sentence)
        }
    }

    private fun reset() {
        _reserved.value = null
        wanted[SEARCH] = ""
        wanted[THEME] = ""
        wanted[SORTING] = SetSort.DEFAULT.identifier
    }

    private companion object {
        const val SEARCH = "galerie_suche"
        const val THEME = "galerie_thema"
        const val SORTING = "galerie_sortierung"
        const val SCROLL = "gallery"
        const val SEARCH_PAUSE_MS = 350L
    }
}

/** The key figures without [set] — for as long as its deletion is pending. */
internal fun withoutSet(k: MetricsView, set: SetView): MetricsView {
    val parts = (set.pieces ?: 0) * set.quantity
    return k.copy(
        totalSets = (k.totalSets - 1).coerceAtLeast(0),
        totalQuantity = (k.totalQuantity - set.quantity).coerceAtLeast(0),
        totalParts = (k.totalParts - parts).coerceAtLeast(0),
        partsFromSets = k.partsFromSets?.let { (it - parts).coerceAtLeast(0) },
        totalMinifigs = (k.totalMinifigs - (set.minifigs ?: 0) * set.quantity).coerceAtLeast(0),
        totalInstructions = (k.totalInstructions - set.instructions.size).coerceAtLeast(0),
    )
}

/**
 * Delete a set: success, and the sentence for the message channel. Shared with
 * the set detail, which offers the same path.
 */
internal suspend fun setDelete(sets: SetsRepository, texts: Texts, setNumber: String, name: String = setNumber): Pair<Boolean, String?> =
    when (val r = sets.deleteSet(setNumber)) {
        is Outcome.Success -> true to texts.text(R.string.vm_set_deleted, name)
        is Outcome.Failure -> false to texts.messageForSnackbar(r)
    }
