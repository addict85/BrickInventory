package ch.brickinventoryapp.parts.ui

import ch.brickinventoryapp.model.domain.CategoryView
import ch.brickinventoryapp.model.domain.ColorView
import ch.brickinventoryapp.model.domain.FigureOrder
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.FilterColorView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.MinifigsMetricsView
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.PartsMetricsView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.state.ui.viewmodel.Fetched
import ch.brickinventoryapp.state.ui.viewmodel.Revalidated
import ch.brickinventoryapp.uistate.ListView
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map

/** A tab's two lists as one source: from sets and entered by hand; the second can be missing (table). */
internal data class TwoLists<A, B>(val fromSets: List<A>, val manual: List<B>?)

/**
 * Both lists of a source as one stored value, never loaded as long as the first one is. The second
 * stays null until it was loaded itself: the scroll position waits for it before jumping back.
 */
internal fun <A, B> twoLists(first: Flow<Local<A>>, second: Flow<Local<B>>): Flow<Local<TwoLists<A, B>>> =
    combine(first, second) { a, b -> Local(listOf(TwoLists(a.list, b.list.takeIf { b.state != null })), a.state) }

/** The side fetches of the parts tab: key figures and the filters' value lists. */
internal data class PartsExtras(
    val stats: Fetched<PartsMetricsView?>,
    val filterColors: Fetched<List<FilterColorView>>,
    val categories: Fetched<List<CategoryView>>,
    val colors: Fetched<List<ColorView>>,
)

/** A source's lists with the parts from sets already unique and in the chosen order. */
private class SortedListing(
    val revalidated: Revalidated<TwoLists<PartView, ManualPartView>>,
    val lists: TwoLists<PartView, ManualPartView>?,
    val parts: List<PartView>,
)

/**
 * The parts tab's state from its inputs, without a ViewModel: the filter as set, the source with
 * how its refresh went, and the side fetches. A source never loaded shows nothing; a failed side
 * fetch leaves the list and offers the retry ([PartsUiState.extrasFetch]). Sorting 20,000 parts
 * runs on [compute] and only when the list or the order changes ([LastArranged]), not when a side fetch
 * arrives or a refresh starts and ends.
 */
internal fun partsState(
    filter: Flow<PartsFilter>,
    listing: Flow<Revalidated<TwoLists<PartView, ManualPartView>>>,
    extras: Flow<PartsExtras>,
    compute: CoroutineDispatcher,
): Flow<PartsUiState> {
    val sortedListing = flow {
        val sorter = PartsSorter()
        val arranged = LastArranged<PartView, PartsFilter.Order> { l, order -> sorter.sorted(unique(l), order) }
        val orders = filter.map { it.order }.distinctUntilChanged()
        emitAll(
            combine(listing, orders) { l, order ->
                val lists = l.local.single.takeIf { l.local.state != null }
                SortedListing(l, lists, arranged(lists?.fromSets.orEmpty(), order))
            }
        )
    }.flowOn(compute)
    return combine(filter, sortedListing, extras) { f, s, x ->
        val l = s.revalidated
        val failed = listOf(x.stats.load, x.filterColors.load, x.categories.load, x.colors.load).firstOrNull { it is Load.Failure }
        PartsUiState(
            parts = s.parts, manualParts = s.lists?.manual, filter = f,
            partsFilterColors = x.filterColors.value.orEmpty(), partsCategories = x.categories.value.orEmpty(),
            partsFetch = if (l.fetch is Load.Data) Load.Data(Unit) else l.fetch, partsOfflineStatus = l.offlineState,
            partsStats = x.stats.value, partsColors = x.colors.value.orEmpty(), extrasFetch = failed ?: Load.Data(Unit)
        )
    }
}

/** One tile per part and color: the grid keys its items by both, a second one would crash it. */
internal fun unique(parts: List<PartView>): List<PartView> {
    val seen = HashSet<Pair<String, Int>>(parts.size * 2)
    return parts.filter { seen.add(it.partNumber to it.colorId) }
}

private class SortedFigures(
    val revalidated: Revalidated<TwoLists<FigureView, ManualMinifigView>>,
    val lists: TwoLists<FigureView, ManualMinifigView>?,
    val figures: List<FigureView>,
    val order: FigureOrder,
)

/**
 * The figures tab's state, built the same way; the key figures are its one side fetch. The order
 * sorts on [compute] and only when the list or the order changes.
 */
internal fun figuresState(
    search: Flow<String>,
    view: Flow<ListView>,
    order: Flow<FigureOrder>,
    listing: Flow<Revalidated<TwoLists<FigureView, ManualMinifigView>>>,
    metrics: Flow<Fetched<MinifigsMetricsView>>,
    compute: CoroutineDispatcher,
): Flow<MinifigsUiState> {
    val sortedListing = flow {
        val arranged = LastArranged<FigureView, FigureOrder> { l, o -> o.sort(l) }
        emitAll(
            combine(listing, order.distinctUntilChanged()) { l, o ->
                val lists = l.local.single.takeIf { l.local.state != null }
                SortedFigures(l, lists, arranged(lists?.fromSets.orEmpty(), o), o)
            }
        )
    }.flowOn(compute)
    return combine(search, view, sortedListing, metrics) { q, v, s, m ->
        val l = s.revalidated
        MinifigsUiState(
            minifigs = s.figures,
            manualFigs = s.lists?.manual,
            minifigStats = m.value ?: MinifigsMetricsView(),
            minifigsFetch = if (l.fetch is Load.Data) Load.Data(Unit) else l.fetch,
            metricsFetch = if (m.load is Load.Failure) m.load else Load.Data(Unit),
            minifigsOfflineStatus = l.offlineState,
            minifigsQuery = q,
            minifigsView = v,
            order = s.order,
        )
    }
}
