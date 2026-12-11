package ch.brickinventoryapp.parts.ui

import ch.brickinventoryapp.model.domain.CategoryView
import ch.brickinventoryapp.model.domain.ColorView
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
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine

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

/**
 * The parts tab's state from its inputs, without a ViewModel: the filter as set, the source with
 * how its refresh went, and the side fetches. A source never loaded shows nothing; a failed side
 * fetch leaves the list and offers the retry ([PartsUiState.extrasFetch]).
 */
internal fun partsState(
    filter: Flow<PartsFilter>,
    listing: Flow<Revalidated<TwoLists<PartView, ManualPartView>>>,
    extras: Flow<PartsExtras>,
): Flow<PartsUiState> = combine(filter, listing, extras) { f, l, x ->
    val lists = l.local.single.takeIf { l.local.state != null }
    val parts = sorted(lists?.fromSets.orEmpty(), f.order)
    val failed = listOf(x.stats.load, x.filterColors.load, x.categories.load, x.colors.load).firstOrNull { it is Load.Failure }
    PartsUiState(
        parts = parts, manualParts = lists?.manual, partsTotal = parts.size, partsPage = 1, filter = f,
        partsFilterColors = x.filterColors.value.orEmpty(), partsCategories = x.categories.value.orEmpty(),
        partsFetch = if (l.fetch is Load.Data) Load.Data(Unit) else l.fetch, partsOfflineStatus = l.offlineState,
        partsStats = x.stats.value, partsColors = x.colors.value.orEmpty(), extrasFetch = failed ?: Load.Data(Unit)
    )
}

/** The figures tab's state, built the same way; the key figures are its one side fetch. */
internal fun figuresState(
    search: Flow<String>,
    view: Flow<ListView>,
    listing: Flow<Revalidated<TwoLists<FigureView, ManualMinifigView>>>,
    metrics: Flow<Fetched<MinifigsMetricsView>>,
): Flow<MinifigsUiState> = combine(search, view, listing, metrics) { q, v, l, m ->
    val lists = l.local.single.takeIf { l.local.state != null }
    MinifigsUiState(
        minifigs = lists?.fromSets.orEmpty(),
        manualFigs = lists?.manual,
        minifigStats = m.value ?: MinifigsMetricsView(),
        minifigsFetch = if (l.fetch is Load.Data) Load.Data(Unit) else l.fetch,
        metricsFetch = if (m.load is Load.Failure) m.load else Load.Data(Unit),
        minifigsOfflineStatus = l.offlineState,
        minifigsQuery = q,
        minifigsView = v
    )
}
