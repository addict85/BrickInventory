package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.dataapi.share.SharePage
import ch.brickinventoryapp.model.domain.FigureOrder
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.MinifigsMetricsView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.Loaded
import ch.brickinventoryapp.share.ui.viewmodel.Paged
import ch.brickinventoryapp.ui.components.LocalOpenDetail
import ch.brickinventoryapp.ui.components.Moved
import ch.brickinventoryapp.ui.components.ReadableColumns
import ch.brickinventoryapp.ui.components.SkeletonRaster
import ch.brickinventoryapp.ui.components.SortMenu
import ch.brickinventoryapp.ui.components.detailKey
import ch.brickinventoryapp.ui.components.rememberTypedText
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uiinventory.parts.MINIFIG_COLUMN
import ch.brickinventoryapp.uiinventory.parts.ManualFigTile
import ch.brickinventoryapp.uiinventory.parts.MinifigCard
import ch.brickinventoryapp.uiinventory.parts.MinifigTableRow
import ch.brickinventoryapp.uiinventory.parts.MinifigsMetrics
import ch.brickinventoryapp.uiinventory.parts.SectionHeader
import ch.brickinventoryapp.uiinventory.ui.FilterSheetFrame
import ch.brickinventoryapp.uiinventory.ui.SearchWithFilter
import ch.brickinventoryapp.uiinventory.ui.ViewSection
import ch.brickinventoryapp.uistate.ListView

/** The minifigures tab's state for a guest. */
public data class GuestMinifigsState(
    val search: String = "",
    val order: FigureOrder = FigureOrder.DEFAULT,
    val view: ListView = ListView.CARDS,
    val figs: Paged<SharePage<FigureView>> = Paged(),
    val manual: Loaded<SharePage<ManualMinifigView>> = Loaded(),
    val stats: Loaded<MinifigsMetricsView> = Loaded(),
)

/** The controls the guest's parts and minifigures lists share: search, order, view, paging and refresh. */
public class GuestListControls<O>(
    public val search: (String) -> Unit,
    public val order: (O) -> Unit,
    public val view: (ListView) -> Unit,
    public val more: () -> Unit,
    public val refresh: () -> Unit,
)

/** What the guest's minifigures tab can do: its list controls and where a tap leads. */
public class GuestMinifigsActions(
    public val list: GuestListControls<FigureOrder>,
    public val open: (figNumber: String) -> Unit,
    /** A single figure opens the owner's page of a manual entry, a figure from sets its sheet. */
    public val openManual: (figNumber: String) -> Unit,
)

/**
 * The owner's minifigures, read-only: search, sort, the view in the filter sheet, the counters, the single
 * figures as their own section and the figures from sets as tiles or table rows.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun GuestMinifigs(
    state: GuestMinifigsState,
    env: GuestEnv,
    actions: GuestMinifigsActions,
    gridState: LazyGridState = rememberLazyGridState(),
) {
    var searchInput by rememberTypedText(state.search)
    var showFilter by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        SearchWithFilter(
            value = searchInput,
            onValue = {
                searchInput = it
                actions.list.search(it)
            },
            placeholder = stringResource(R.string.minifigs_search_placeholder),
            activeFilter = 0,
            onFilter = { showFilter = true },
            sorting = {
                SortMenu(
                    options = FigureOrder.entries.map { it to stringResource(it.label()) },
                    chosen = state.order,
                    onChoice = actions.list.order,
                    default = FigureOrder.DEFAULT,
                )
            },
        )
        val page = state.figs.value
        val failure = state.figs.failure
        val manual = state.manual.value?.rows.orEmpty()
        when {
            page == null && failure != null -> AreaFailure(failure, actions.list.refresh)
            page == null -> SkeletonRaster(ReadableColumns(MINIFIG_COLUMN), tileHeight = 196.dp)
            page.rows.isEmpty() && manual.isEmpty() && searchInput.isNotBlank() -> NoHits(searchInput)
            else -> PullToRefreshBox(
                isRefreshing = state.figs.loading,
                onRefresh = actions.list.refresh,
                modifier = Modifier.fillMaxSize(),
            ) {
                FigsGrid(state, page, manual, env, actions, gridState)
            }
        }
    }
    if (showFilter) FilterSheetFrame(onClose = { showFilter = false }, onReset = null) { ViewSection(state.view, actions.list.view) }
}

private fun FigureOrder.label(): Int = when (this) {
    FigureOrder.NAME -> R.string.parts_order_name
    FigureOrder.NUMBER -> R.string.minifigs_order_number
    FigureOrder.QUANTITY -> R.string.parts_order_quantity
}

@Composable
private fun FigsGrid(
    state: GuestMinifigsState,
    page: SharePage<FigureView>,
    manual: List<ManualMinifigView>,
    env: GuestEnv,
    actions: GuestMinifigsActions,
    gridState: LazyGridState,
) {
    val figs = remember(page.rows, state.order) { state.order.sort(page.rows.distinctBy { it.figNumber }) }
    val table = state.view == ListView.TABLE
    // The figure whose detail is open next to it (wide window); its tile is marked, as the owner's.
    val chosen = LocalOpenDetail.current
    LazyVerticalGrid(
        state = gridState,
        columns = ReadableColumns(MINIFIG_COLUMN),
        modifier = Modifier.testTag("guest-minifigs"),
        contentPadding = PaddingValues(Spacing.medium),
        horizontalArrangement = Arrangement.spacedBy(Spacing.small),
        verticalArrangement = Arrangement.spacedBy(Spacing.small),
    ) {
        state.stats.value?.let { stats -> item(span = { GridItemSpan(maxLineSpan) }, key = "figs-stats") { MinifigsMetrics(stats) } }
        if (manual.isNotEmpty()) {
            item(
                span = { GridItemSpan(maxLineSpan) },
                key = "manual-header"
            ) { SectionHeader(stringResource(R.string.minifigs_manual_section)) }
            items(manual, key = { "manual-${it.id}" }) { fig ->
                Moved { ManualFigTile(fig, env.serverUrl, env.imageLoader, env.currency) { actions.openManual(fig.figNumber) } }
            }
            if (figs.isNotEmpty()) {
                item(
                    span = { GridItemSpan(maxLineSpan) },
                    key = "sets-header"
                ) { SectionHeader(stringResource(R.string.minifigs_sets_section)) }
            }
        }
        items(figs, key = { it.figNumber }, span = { if (table) GridItemSpan(maxLineSpan) else GridItemSpan(1) }) { fig ->
            val open = { actions.open(fig.figNumber) }
            Moved {
                if (table) {
                    MinifigTableRow(
                        fig,
                        env.serverUrl,
                        env.imageLoader,
                        open
                    )
                } else {
                    MinifigCard(fig, env.serverUrl, env.imageLoader, open, picked = chosen == detailKey("fig", fig.figNumber))
                }
            }
        }
        loadMore(state.figs.more, state.figs.loadingMore, page.rows.size, actions.list.more)
    }
}
