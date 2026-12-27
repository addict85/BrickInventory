package ch.brickinventoryapp.share.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.dataapi.share.SharePage
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedPartsFacts
import ch.brickinventoryapp.dataapi.share.SharedPartsQuery
import ch.brickinventoryapp.dataapi.share.SharedSetsPage
import ch.brickinventoryapp.dataapi.share.SharedSetsQuery
import ch.brickinventoryapp.model.data.SparePartChoice
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.FigureOrder
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.MinifigsMetricsView
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.SetSort
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.domain.WantedSort
import ch.brickinventoryapp.uistate.ListView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** A typed search waits this long for the next key before it asks the server, as the owner's lists do. */
internal const val SEARCH_PAUSE_MS = 300L

/** The owner's periods of the value curve; the server knows the same words. */
public const val DEFAULT_PERIOD: String = "month"

/** Where an area's loads report to: the share's server and the share as a whole; [saved] keeps its filters. */
internal class AreaContext(
    val scope: CoroutineScope,
    val content: SharedContent,
    val id: String,
    val events: PagerEvents,
    val saved: SavedStateHandle,
)

/**
 * A value of an area kept in the saved state as a list of plain values, so that after the process ends the guest
 * finds his filters again, as the owner's lists keep theirs.
 */
internal class Kept<T>(
    private val saved: SavedStateHandle,
    private val key: String,
    initial: T,
    private val write: (T) -> List<Any?>,
    read: (List<Any?>) -> T,
) {
    private val flow = MutableStateFlow(saved.get<ArrayList<Any?>>(key)?.let { runCatching { read(it) }.getOrNull() } ?: initial)
    val state: StateFlow<T> = flow.asStateFlow()
    val value: T get() = flow.value

    fun update(change: (T) -> T) {
        flow.update(change)
        saved[key] = ArrayList(write(flow.value))
    }
}

/** Loads an area the first time it is shown, not every time the guest comes back to it. */
internal abstract class GuestArea {
    private var started = false

    fun start() {
        if (!started) {
            started = true
            refresh()
        }
    }

    abstract fun refresh()
}

/** The owner's gallery: filters, the sets page by page and the collection's counters above them. */
internal class GuestGallery(c: AreaContext) : GuestArea() {
    private val _query = Kept(c.saved, "sets", SharedSetsQuery(), { listOf(it.search, it.theme, it.sort) }) {
        SharedSetsQuery(it[0] as String, it[1] as String, it[2] as SetSort)
    }
    val query: StateFlow<SharedSetsQuery> = _query.state
    val sets = GuestPager(c.scope, SETS_SHAPE, c.events) { page -> c.content.sets(c.id, _query.value, page) }
    val stats = GuestSingle<MetricsView>(c.scope, c.events) { c.content.stats(c.id) }

    override fun refresh() {
        sets.reload()
        stats.reload()
    }

    fun search(text: String) {
        _query.update { it.copy(search = text) }
        sets.reload(SEARCH_PAUSE_MS)
    }

    fun theme(theme: String) {
        _query.update { it.copy(theme = theme) }
        sets.reload()
    }

    fun sort(sort: SetSort) {
        _query.update { it.copy(sort = sort) }
        sets.reload()
    }
}

/** The owner's parts tab: filters, the single parts, the parts from sets and the counters. */
internal class GuestParts(c: AreaContext) : GuestArea() {
    private val _query = Kept(
        c.saved,
        "parts",
        SharedPartsQuery(),
        { listOf(it.search, it.color, it.category, it.spare, it.order, it.withSets) },
    ) {
        SharedPartsQuery(
            it[0] as String,
            it[1] as String,
            it[2] as String,
            it[3] as SparePartChoice,
            it[4] as String,
            withSets = it[5] as Boolean
        )
    }
    val query: StateFlow<SharedPartsQuery> = _query.state
    val parts = GuestPager(c.scope, pageShape<PartView>(), c.events) { page -> c.content.parts(c.id, _query.value, page) }
    val manual =
        GuestSingle<SharePage<ManualPartView>>(
            c.scope,
            c.events
        ) { allPages { page -> c.content.manualParts(c.id, _query.value.search, page) } }
    val facts = GuestSingle<SharedPartsFacts>(c.scope, c.events) { c.content.partsFacts(c.id) }

    override fun refresh() {
        parts.reload()
        manual.reload()
        facts.reload()
    }

    fun search(text: String) {
        _query.update { it.copy(search = text) }
        parts.reload(SEARCH_PAUSE_MS)
        manual.reload(SEARCH_PAUSE_MS)
    }

    fun change(transform: (SharedPartsQuery) -> SharedPartsQuery) {
        _query.update(transform)
        parts.reload()
    }

    fun color(color: String) = change { it.copy(color = color) }

    fun category(category: String) = change { it.copy(category = category) }

    fun spare(spare: SparePartChoice) = change { it.copy(spare = spare) }

    fun order(order: String) = change { it.copy(order = order) }

    // The table asks the server for the sets of each part, as the owner's table does.
    fun view(view: ListView) = change { it.copy(withSets = view == ListView.TABLE) }
}

/** The owner's minifigures: search, order, the figures page by page, the single ones and the counters. */
internal class GuestMinifigs(c: AreaContext) : GuestArea() {
    private val _search = Kept(c.saved, "figs.search", "", { listOf(it) }) { it[0] as String }
    val search: StateFlow<String> = _search.state
    private val _order = Kept(c.saved, "figs.order", FigureOrder.DEFAULT, { listOf(it) }) { it[0] as FigureOrder }
    val order: StateFlow<FigureOrder> = _order.state
    private val _view = Kept(c.saved, "figs.view", ListView.CARDS, { listOf(it) }) { it[0] as ListView }
    val view: StateFlow<ListView> = _view.state
    val figs = GuestPager(c.scope, pageShape<FigureView>(), c.events) { page ->
        c.content.minifigs(c.id, _search.value, null, page)
    }
    val manual =
        GuestSingle<SharePage<ManualMinifigView>>(
            c.scope,
            c.events
        ) { allPages { page -> c.content.manualMinifigs(c.id, _search.value, page) } }
    val stats = GuestSingle<MinifigsMetricsView>(c.scope, c.events) { c.content.minifigStats(c.id) }

    override fun refresh() {
        figs.reload()
        manual.reload()
        stats.reload()
    }

    fun search(text: String) {
        _search.update { text }
        figs.reload(SEARCH_PAUSE_MS)
        manual.reload(SEARCH_PAUSE_MS)
    }

    // The owner's app sorts the loaded figures itself (FigureOrder); the guest's does the same.
    fun order(order: FigureOrder) {
        _order.update { order }
    }

    fun view(view: ListView) {
        _view.update { view }
    }
}

/** What the wishlist asks the server for. */
public data class WantedQuery(val search: String = "", val condition: Condition? = null, val sort: WantedSort = WantedSort.DEFAULT)

/** The owner's wishlist, page by page, with its search, condition and sort. */
internal class GuestWanted(c: AreaContext) : GuestArea() {
    private val _query = Kept(c.saved, "wanted", WantedQuery(), { listOf(it.search, it.condition, it.sort) }) {
        WantedQuery(it[0] as String, it[1] as Condition?, it[2] as WantedSort)
    }
    val query: StateFlow<WantedQuery> = _query.state
    val items = GuestPager(c.scope, pageShape<WantedItemView>(), c.events) { page ->
        val q = _query.value
        c.content.wanted(c.id, q.search, q.condition, q.sort, page)
    }

    override fun refresh() = items.reload()

    fun search(text: String) {
        _query.update { it.copy(search = text) }
        items.reload(SEARCH_PAUSE_MS)
    }

    fun condition(condition: Condition?) {
        _query.update { it.copy(condition = condition) }
        items.reload()
    }

    fun sort(sort: WantedSort) {
        _query.update { it.copy(sort = sort) }
        items.reload()
    }
}

/** The owner's finances: the overview of a period and the valued sets, parts and minifigures. */
internal class GuestFinances(c: AreaContext) : GuestArea() {
    private val _period = Kept(c.saved, "finances.period", DEFAULT_PERIOD, { listOf(it) }) { it[0] as String }
    val period: StateFlow<String> = _period.state
    private val _categories =
        Kept<Set<String>>(c.saved, "finances.categories", emptySet(), { it.toList() }) { l -> l.map { it as String }.toSet() }
    val categories: StateFlow<Set<String>> = _categories.state
    val overview = GuestSingle<FinanceOverviewView>(c.scope, c.events) { c.content.financeOverview(c.id, _period.value) }
    val sets = GuestSingle<ValuationView>(c.scope, c.events) { c.content.valuedSets(c.id, "", VALUE_SORT) }
    val parts = GuestSingle<PartsValuationView>(c.scope, c.events) { c.content.valuedParts(c.id, "", VALUE_SORT) }
    val figs = GuestSingle<FiguresValuationView>(c.scope, c.events) { c.content.valuedMinifigs(c.id, "", VALUE_SORT) }

    override fun refresh() {
        overview.reload()
        sets.reload()
        parts.reload()
        figs.reload()
    }

    fun period(period: String) {
        _period.update { period }
        overview.reload()
    }

    /** As the owner's chips: tapping one narrows to it, tapping it again widens back. */
    fun toggle(category: String) {
        _categories.update { if (category in it) it - category else it + category }
    }

    fun all() {
        _categories.update { emptySet() }
    }

    private companion object {
        const val VALUE_SORT = "value"
    }
}

/**
 * Every page of a list the owner's screen shows whole, as his single parts and figures: one section above the
 * others, which would otherwise end after the server's first page.
 */
internal suspend fun <T> allPages(fetch: suspend (page: Int) -> ShareResult<SharePage<T>>): ShareResult<SharePage<T>> {
    val rows = mutableListOf<T>()
    var page = 1
    while (true) {
        val r = fetch(page)
        if (r !is ShareResult.Ok) return r
        rows += r.value.rows
        // The total stays the server's: the count above the rows then says that the list goes on.
        val done = r.value.rows.isEmpty() || rows.size >= r.value.total || page == MAX_GUEST_PAGES
        if (done) return ShareResult.Ok(r.value.copy(rows = rows))
        page++
    }
}

/**
 * The share's server is a stranger's: one that names a wrong total would otherwise fill the memory. Far above any
 * collection's single parts (60 rows a page).
 */
internal const val MAX_GUEST_PAGES = 100

/** The theme list for the filter: the first page's, so a filtered page does not shrink the choice. */
internal fun SharedSetsPage?.themesOrEmpty(): List<String> = this?.themes.orEmpty()
