package ch.brickinventoryapp.collection.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.collection.ui.GalleryFilters
import ch.brickinventoryapp.collection.ui.GalleryUiState
import ch.brickinventoryapp.collection.ui.galleryState
import ch.brickinventoryapp.dataapi.account.AccountView
import ch.brickinventoryapp.dataapi.collection.SetsRepository
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.SetSort
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.domain.TilePrice
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.ui.viewmodel.AreaContext
import ch.brickinventoryapp.state.ui.viewmodel.FilterChoice
import ch.brickinventoryapp.state.ui.viewmodel.Messages
import ch.brickinventoryapp.state.ui.viewmodel.Requests
import ch.brickinventoryapp.state.ui.viewmodel.Revalidated
import ch.brickinventoryapp.state.ui.viewmodel.Texts
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.afterPause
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
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject

/**
 * The set collection. Search, theme and sorting live in the [SavedStateHandle]; with account and storage
 * filter they pick the source (store, or the account view across accounts) for [galleryState].
 */
@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
public class GalleryViewModel @Inject constructor(
    area: AreaContext,
    private val scrollMemory: ScrollMemory,
    private val sets: SetsRepository,
    private val accountView: AccountView,
    figures: GalleryFigures,
    private val wanted: SavedStateHandle,
) : ViewModel(), FilterChoice by area.filter {
    private val session: Session = area.session
    private val filter: FilterChoice = area.filter
    private val messages: Messages = area.messages
    private val writes = area.writes

    public val state: StateFlow<AppUiState> = session.state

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
        source = { q ->
            if (q.accounts != null) {
                accountView.gallery.observe(
                    q
                )
            } else {
                sets.observeSets(q.search, q.theme, q.storageLocation, q.sort)
            }
        },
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

    private val stats: Flow<MetricsView?> = figures.stats(account, merge(session.servers(), again))

    /** Price and P&L for the tiles; the tab's error comes from the list, not from this addition. */
    private val tilePrices: Flow<Map<String, TilePrice>> = figures.tilePrices(account, merge(session.servers(), again))

    /** A deleted set that can still be brought back — the snackbar's „Rückgängig“. */
    public data class ReservedDelete(val setNumber: String, val name: String, val set: SetView? = null)

    private val _reserved = MutableStateFlow<ReservedDelete?>(null)
    public val marked: StateFlow<ReservedDelete?> = _reserved.asStateFlow()

    /**
     * The gallery without the set pending deletion: the store keeps it until the
     * server deletion completes, and „Rückgängig“ brings it back this way without a reload.
     */
    public val galleryState: StateFlow<GalleryUiState> =
        combine(
            // The themes of a whole collection are collected and sorted off the main thread.
            galleryState(
                filters,
                listing.onStart { emit(Revalidated(Local(emptyList(), null), Load.Loads)) },
                stats.onStart { emit(null) }
            ).flowOn(area.compute),
            _reserved,
            sets.observeWaiting().onStart { emit(emptySet()) }
        ) { st, v, w -> withWaiting(withoutReserved(st, v), w) }
            .stateIn(
                viewModelScope,
                WHILE_SHOWN,
                // Loading until the listing answers: a default of „loaded“ would report an empty gallery drawn.
                GalleryUiState(
                    fetch = Load.Loads,
                    galleryQuery = search.value,
                    galleryTheme = theme.value,
                    gallerySort = SetSort.from(sorting.value)
                )
            )

    /** Market price and P&L per set; its own flow because it arrives after the list. */
    public val prices: StateFlow<Map<String, TilePrice>> = tilePrices.stateIn(viewModelScope, WHILE_SHOWN, emptyMap())

    /** The list, key figures and prices anew; the store shows what it has meanwhile. */
    public fun loadSets() {
        pulled.set(true)
        again.request()
    }

    public fun setGalleryQuery(q: String) {
        scrollMemory.forgetNow(SCROLL)
        wanted[SEARCH] = q
    }

    public fun setGalleryTheme(theme: String) {
        scrollMemory.forgetNow(SCROLL)
        wanted[THEME] = theme
    }

    public fun setGallerySort(sort: SetSort) {
        scrollMemory.forgetNow(SCROLL)
        wanted[SORTING] = sort.identifier
    }

    /**
     * Pull-to-refresh: list, key figures and the filter lists. If their
     * single fetch at startup had failed, account and storage filters would otherwise be missing until the
     * next start.
     */
    public fun refresh() {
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
    public fun markForDeletion(setNumber: String, name: String) {
        executeDelete()
        val set = galleryState.value.sets.firstOrNull { it.setNumber == setNumber }
        _reserved.value = ReservedDelete(setNumber, name, set)
    }

    /**
     * The set pending deletion remains; it was in the store the whole time.
     * [only]: only this one — the snackbar of a superseded deletion does not bring back the next one.
     */
    public fun undo(only: ReservedDelete? = null) {
        val v = _reserved.value ?: return
        if (only != null && v != only) return
        _reserved.value = null
    }

    /**
     * [only]: only this one. When the snackbar of a superseded deletion ends, it must not
     * carry out the new one — otherwise it would be deleted without „Rückgängig“.
     */
    public fun executeDelete(only: ReservedDelete? = null) {
        val v = _reserved.value ?: return
        if (only != null && v != only) return
        _reserved.value = null
        deleteSet(v.setNumber, successReport = false)
    }

    /** [successReport] off, when „gelöscht“ was already in the snackbar together with „Rückgängig“. */
    public fun deleteSet(setNumber: String, successReport: Boolean = true) {
        writes.launch {
            val (deleted, sentence) = setDelete(sets, messages, setNumber)
            if (!deleted || successReport) messages.show(sentence)
        }
    }

    private companion object {
        const val SEARCH = "galerie_suche"
        const val THEME = "galerie_thema"
        const val SORTING = "galerie_sortierung"
        const val SCROLL = "gallery"
        const val SEARCH_PAUSE_MS = 350L
    }
}

// The key figures likewise: next to two tiles there would otherwise still be „3 Sets“.
private fun withoutReserved(st: GalleryUiState, v: GalleryViewModel.ReservedDelete?): GalleryUiState =
    if (v == null) {
        st
    } else {
        st.copy(
            sets = st.sets.filterNot { it.setNumber == v.setNumber },
            stats = st.stats?.let { k -> v.set?.let { withoutSet(k, it) } ?: k }
        )
    }

/**
 * The key figures come from the server and lack a set added offline; its tile would stand next to „3 Sets“.
 * Only rows the store created itself count (no name yet): a waiting step on a known set changes no set count.
 */
private fun withWaiting(st: GalleryUiState, waiting: Set<String>): GalleryUiState {
    val fresh = st.sets.filter { it.setNumber in waiting && it.name == null }
    val stats = st.stats?.takeIf { fresh.isNotEmpty() }?.let { k ->
        k.copy(totalSets = k.totalSets + fresh.size, totalQuantity = k.totalQuantity + fresh.sumOf { it.quantity })
    } ?: st.stats
    return st.copy(waiting = waiting, stats = stats)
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
