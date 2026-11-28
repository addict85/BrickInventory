package ch.brickinventoryapp.catalog.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.catalog.ui.CatalogTarget
import ch.brickinventoryapp.catalog.ui.CatalogUiState
import ch.brickinventoryapp.catalog.ui.WantedRequest
import ch.brickinventoryapp.dataapi.alarm.AlarmInput
import ch.brickinventoryapp.dataapi.catalog.CatalogRepository
import ch.brickinventoryapp.dataapi.collection.AlarmRepository
import ch.brickinventoryapp.dataapi.collection.WantedRepository
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.model.domain.CatalogDetailView
import ch.brickinventoryapp.model.domain.CatalogMetaView
import ch.brickinventoryapp.model.domain.CatalogPageView
import ch.brickinventoryapp.model.domain.CatalogSetView
import ch.brickinventoryapp.model.domain.CatalogSort
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.domain.YearCountView
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.viewmodel.Texts
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.afterPause
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.ScrollMemory
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * How long the list must stay still before its visible pages are fetched:
 * 150 ms as in the web app (`_ladeSichtbareSeiten`). A drag across the whole bar
 * thus collapses into one fetch; shorter than a touch interval wouldn't debounce anything.
 */
internal const val VIEWPORT_REST_MS = 150L

/** Typing in the search: the list waits for this pause (as the other tabs). */
private const val SEARCH_PAUSE_MS = 350L

private const val QUERY = "catalog.query"
private const val THEME = "catalog.theme"
private const val YEAR = "catalog.year"
private const val SORT = "catalog.sort"

/** What the server filters the catalog by; a new value is a new list. */
internal data class CatalogFilters(val query: String, val themeId: Int?, val year: Int?, val sort: CatalogSort)

/**
 * The catalog as its own ViewModel. Search and filters live in the [SavedStateHandle] and are
 * the inputs; list, year bar and metadata follow them while someone observes. Scoped to the
 * catalog's navigation graph (CatalogTarget.Area, see CatalogGraph), not to one destination:
 * list and detail share the instance, so the list sees the detail's "I own this".
 */
@OptIn(ExperimentalCoroutinesApi::class)
@Suppress("LongParameterList") // One ViewModel per screen; splitting its dependencies is still open.
@HiltViewModel
internal class CatalogViewModel @Inject constructor(
    private val catalog: CatalogRepository,
    private val messages: MessageChannel,
    /** Texts in the app's language and error messages like everywhere else (AppTexts). */
    private val texts: Texts,
    /** Watchlist and price alert: the detail shows the item and creates it, without knowing the collection. */
    private val wantedList: WantedRepository,
    private val alerts: AlarmRepository,
    private val scrollMemory: ScrollMemory,
    /** Search and filters survive a process death: the list reloads with them, not unfiltered. */
    private val saved: SavedStateHandle,
) : ViewModel(), CatalogActions {

    private val query = saved.getStateFlow(QUERY, "")
    private val themeId = saved.getStateFlow<Int?>(THEME, null)
    private val year = saved.getStateFlow<Int?>(YEAR, null)
    private val sort = saved.getStateFlow<String?>(SORT, null)

    private val filters: Flow<CatalogFilters> = combine(query.afterPause(SEARCH_PAUSE_MS), themeId, year, sort) { q, th, y, s ->
        CatalogFilters(q, th, y, CatalogSort.from(s))
    }

    /** „Try again“: page 1 with the same filters anew. */
    private val again = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    // Retrying happens in the repository, briefly: the error state has its own button.
    private val pager = SparsePager<CatalogFilters, CatalogSetView>(VIEWPORT_REST_MS) { f, page ->
        catalog.getCatalogSets(q = f.query.ifBlank { null }, themeId = f.themeId, yearFrom = f.year, yearTo = f.year,
            sort = f.sort, page = page).mapPage()
    }

    // A new list starts at the top: the remembered position pointed into the old one.
    private val pages = pager.pages(filters, again) { scrollMemory.forgetNow(CatalogTarget.Catalog.rollKey) }

    /**
     * The year bar's numbers for the list's filters, from the server (only it knows them); years
     * without a year drop out as in the web app — their count stays in `total` (CatalogYearMath).
     */
    private val distribution: Flow<List<YearCountView>> = filters.flatMapLatest { f ->
        flow {
            emit(emptyList())
            val r = catalog.getCatalogYearDistribution(q = f.query.ifBlank { null }, themeId = f.themeId, sort = f.sort)
            if (r is Outcome.Success) emit(r.data.filter { it.year != null })
        }
    }

    /** Meta is optional: without it the filters stay empty, the list still works. */
    private val meta: Flow<CatalogMetaView?> = catalog.observeCatalogMeta().map { it.single }
        .refreshingOn(flowOf(Unit)) { catalog.refreshCatalogMeta() }

    private val scrollTo = MutableStateFlow<Int?>(null)
    private val detail = MutableStateFlow<Load<CatalogDetailView>>(Load.Loads)
    /** The set the detail shows, with a counter: asking for the same set again fetches it anew. */
    private val detailFor = MutableStateFlow<Pair<String, Int>?>(null)

    val state: StateFlow<CatalogUiState> = combine(
        combine(query, themeId, year, sort) { q, th, y, s -> CatalogFilters(q, th, y, CatalogSort.from(s)) },
        pages.onStart { emit(Paged()) },
        combine(distribution.onStart { emit(emptyList()) }, meta.onStart { emit(null) }) { d, m -> d to m },
        scrollTo, detail,
    ) { f, p, (d, m), to, det -> shown(f, p, d, m, to, det) }
        .stateIn(viewModelScope, WHILE_SHOWN, shown(currentFilters(), Paged(fetch = Load.Data(Unit)), emptyList(), null, null, detail.value))

    init {
        // The detail is a request of its own: a newer set replaces a running fetch.
        viewModelScope.launch { detailFor.collectLatest { it?.let { (setNumber, _) -> fetchDetail(setNumber) } } }
    }

    private fun currentFilters() = CatalogFilters(query.value, themeId.value, year.value, CatalogSort.from(sort.value))

    private fun shown(f: CatalogFilters, p: Paged<CatalogSetView>, d: List<YearCountView>, m: CatalogMetaView?, to: Int?,
                      det: Load<CatalogDetailView>) = CatalogUiState(
        fetch = p.fetch, loadedPages = p.pages, loadingPages = p.loading, total = p.total, scrollTo = to,
        query = f.query, themeId = f.themeId, year = f.year, sort = f.sort,
        themes = m?.themes.orEmpty(), yearMin = m?.yearMin, yearMax = m?.yearMax, yearDistribution = d, detail = det,
    )

    /** The metadata follow the store; asking again only refreshes it. */
    override fun loadCatalogMeta() {
        viewModelScope.launch { catalog.refreshCatalogMeta() }
    }

    /** The first page with the current filters, anew (the error state's „Try again“). */
    override fun loadCatalogSets() {
        again.tryEmit(Unit)
    }

    /** What the grid currently shows (pages, 1-based); only loaded once it's still. */
    override fun catalogVisible(firstPage: Int, lastPage: Int) = pager.visible(firstPage, lastPage)

    /** Load a page now; one that is there or on its way is skipped. */
    fun ensureCatalogPage(page: Int) = pager.ensure(page)

    /**
     * The bar on the right scrolls the list to a spot. The number goes to the
     * view through the state, because scrolling happens there; catalogScrollConsumed() resets
     * it, otherwise the same spot couldn't be jumped to a second time.
     */
    override fun scrollCatalogTo(number: Int) {
        scrollTo.value = number
    }

    /** The view reports that it has jumped. */
    override fun catalogScrollConsumed() {
        scrollTo.value = null
    }

    override fun setCatalogQuery(q: String) {
        saved[QUERY] = q
    }

    override fun setCatalogTheme(themeId: Int?) {
        saved[THEME] = themeId
    }

    override fun setCatalogYear(year: Int?) {
        saved[YEAR] = year
    }

    override fun setCatalogSort(sort: CatalogSort) {
        saved[SORT] = sort.identifier
    }

    // ── Detail ────────────────────────────────────────────────────────────────────
    /** The watchlist item for [setNumber] from the watchlist cache; null as long as the set isn't on it. */
    fun wanted(setNumber: String): Flow<WantedItemView?> =
        wantedList.observeWanted().map { l -> l.list.firstOrNull { it.setNumber == setNumber } }

    /** Watchlist, and if a threshold is given, the price alert right along with it. */
    fun track(w: WantedRequest) {
        viewModelScope.launch {
            when (val r = wantedList.createWantedItem(w.setNumber, w.condition, w.account)) {
                is Outcome.Failure ->
                    messages.show(texts.messageForSnackbar(r)?.let { Message.Resource(R.string.vm_error, listOf(it)) })
                is Outcome.Success -> {
                    AlarmInput.number(w.thresholdRaw)?.let { alerts.setPriceAlarm(w.setNumber, w.direction, it, w.condition) }
                    messages.show(Message.Resource(if (r.data) R.string.wanted_added else R.string.wanted_already))
                }
            }
        }
    }

    fun loadCatalogDetail(setNumber: String) {
        detailFor.update { setNumber to (it?.second ?: 0) + 1 }
    }

    private suspend fun fetchDetail(setNumber: String) {
        // The watchlist into the cache, so [wanted] knows the item; silent, the detail counts.
        viewModelScope.launch { wantedList.refreshWanted() }
        detail.value = Load.Loads
        // The error belongs in the state, not in a snackbar: the screen has
        // nothing to show without the detail and needs a reason and "Try again".
        detail.value = when (val r = catalog.getCatalogSetDetail(setNumber)) {
            is Outcome.Success -> r.data?.let { Load.Data(it) } ?: Load.Failure(ErrorClass.UNKNOWN, Message.Resource(R.string.err_set_not_found))
            is Outcome.Failure -> loadError(r)
        }
    }

    /**
     * Mark an added set as "I own this". Adding belongs to the
     * gallery, marking to the catalog; the graph calls both in sequence, so
     * the dependency sits at the call site.
     */
    fun markCaptured(setNumber: String, quantity: Int) {
        // Right away, without reloading — across all loaded pages, because the tile can sit on any of them.
        pager.edit { if (it.setNumber == setNumber) it.copy(owned = true, ownedQuantity = it.ownedQuantity + quantity) else it }
        detail.update {
            if (it is Load.Data && it.value.setNumber == setNumber)
                Load.Data(it.value.copy(owned = true, ownedQuantity = it.value.ownedQuantity + quantity)) else it
        }
    }
}

private fun Outcome<CatalogPageView>.mapPage(): Outcome<Page<CatalogSetView>> = when (this) {
    is Outcome.Success -> Outcome.Success(Page(data.sets, data.total), state, buffered)
    is Outcome.Failure -> this
}
