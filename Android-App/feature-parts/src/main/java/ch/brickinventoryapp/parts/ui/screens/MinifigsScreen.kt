package ch.brickinventoryapp.parts.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.FigureEntry
import ch.brickinventoryapp.model.domain.FigureOrder
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.parts.ui.MinifigsUiState
import ch.brickinventoryapp.parts.ui.PartsSessionUiState
import ch.brickinventoryapp.parts.ui.viewmodel.FiguresActions
import ch.brickinventoryapp.parts.ui.viewmodel.MinifigsViewModel
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.FilterCount
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.LoadingIndicator
import ch.brickinventoryapp.ui.components.AddFab
import ch.brickinventoryapp.ui.components.ErrorHint
import ch.brickinventoryapp.ui.components.FabSpace
import ch.brickinventoryapp.ui.components.FormOpening
import ch.brickinventoryapp.ui.components.HintText
import ch.brickinventoryapp.ui.components.LocalOpenDetail
import ch.brickinventoryapp.ui.components.Moved
import ch.brickinventoryapp.ui.components.NoHitsHint
import ch.brickinventoryapp.ui.components.OfflineHint
import ch.brickinventoryapp.ui.components.PartialLoadFailed
import ch.brickinventoryapp.ui.components.ReadableColumns
import ch.brickinventoryapp.ui.components.SkeletonRaster
import ch.brickinventoryapp.ui.components.SortMenu
import ch.brickinventoryapp.ui.components.StateHint
import ch.brickinventoryapp.ui.components.detailKey
import ch.brickinventoryapp.ui.components.largeFont
import ch.brickinventoryapp.ui.components.rememberFormOpening
import ch.brickinventoryapp.ui.components.rememberTypedText
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.loadingIndicator
import ch.brickinventoryapp.ui.sentence
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uiinventory.parts.MINIFIG_COLUMN
import ch.brickinventoryapp.uiinventory.parts.ManualFigTile
import ch.brickinventoryapp.uiinventory.parts.MinifigCard
import ch.brickinventoryapp.uiinventory.parts.MinifigTableRow
import ch.brickinventoryapp.uiinventory.parts.MinifigsMetrics
import ch.brickinventoryapp.uiinventory.parts.SectionHeader
import ch.brickinventoryapp.uiinventory.ui.AccountFilterSection
import ch.brickinventoryapp.uiinventory.ui.FilterSheetFrame
import ch.brickinventoryapp.uiinventory.ui.SearchWithFilter
import ch.brickinventoryapp.uiinventory.ui.ViewSection
import ch.brickinventoryapp.uiinventory.ui.accountFilter
import ch.brickinventoryapp.uistate.ErrorAction
import ch.brickinventoryapp.uistate.ListView
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.OutboxNotice
import ch.brickinventoryapp.uistate.Returned
import ch.brickinventoryapp.uistate.loading
import coil3.ImageLoader

/** What the figures tab shows; the route collects it from the flows. */
internal data class FiguresState(
    val session: PartsSessionUiState,
    val glance: ScopeUiState,
    val figures: MinifigsUiState,
    val storage: StorageUiState,
    /** An entry the server refused, for the form it came from. */
    val returned: Returned<FigureEntry>? = null,
)

/** The figures tab at the navigation destination: passes state and actions to [MinifigsScreen]. */
@Composable
public fun MinifigsRoute(
    vm: MinifigsViewModel,
    imageLoader: ImageLoader,
    onOpenDetail: (figNumber: String) -> Unit = { _ -> },
    gridState: LazyGridState = rememberLazyGridState(),
    /** The scaffold's outbox, named by the offline hint (Tab hands it over). */
    outbox: OutboxNotice = OutboxNotice.None,
) {
    val state by vm.sessionValues.collectAsStateWithLifecycle()
    val glance by vm.viewport.collectAsStateWithLifecycle()
    val figures by vm.minifigsState.collectAsStateWithLifecycle()
    val storageState by vm.storageState.collectAsStateWithLifecycle()
    val returned by vm.returned.collectAsStateWithLifecycle()
    MinifigsScreen(FiguresState(state, glance, figures, storageState, returned), vm, imageLoader, onOpenDetail, gridState, outbox)
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun MinifigsScreen(
    uiState: FiguresState,
    actions: FiguresActions,
    imageLoader: ImageLoader,
    /** Opens the detail view — only the graph knows the NavController. */
    onOpenDetail: (figNumber: String) -> Unit = { _ -> },
    /** Scroll state from outside: the target is discarded when a detail is opened. */
    gridState: LazyGridState = rememberLazyGridState(),
    outbox: OutboxNotice = OutboxNotice.None,
) {
    val glance = uiState.glance
    val partsState = uiState.figures
    val figs = partsState.minifigs
    val isLoading = partsState.minifigsFetch.loading
    val error = partsState.minifigsFetch as? Load.Failure
    val errorText = error?.message?.sentence()
    val householdMembers = glance.householdMembers
    val scopeMode = glance.scopeModes[ScopeFilter.View.MINIFIGS]
        ?: ScopeFilter.ALL
    val manualFigs = partsState.manualFigs ?: emptyList()

    val onRefresh: () -> Unit = { actions.loadMinifigs() }
    val onScopeChange: (String) -> Unit = { actions.setScope(ScopeFilter.View.MINIFIGS, it) }

    // Search text from the state, filtering happens on the server — as with the parts and
    // in the gallery, so that the search rule exists only once (reasoning in
    // PartsRepository.getMinifigs). remember(partsState.minifigsQuery): the field holds
    // the text itself while typing, but takes over one set from outside (clearing
    // on sign-out, restoring).
    var search by rememberTypedText(partsState.minifigsQuery)
    val view = partsState.minifigsView
    val add = rememberFormOpening(uiState.returned, actions::returnedTaken)

    var showFilter by rememberSaveable { mutableStateOf(false) }

    // From large font on, "Erfassen" stands in the button row below the search (SearchWithFilter).
    val large = largeFont()
    val addText = stringResource(R.string.minifigs_add)
    // "No results" (filtered) and "empty" are separate cases, and a load error is
    // neither: otherwise it would look like an empty collection.
    val minifigsFiltered = search.isNotBlank() || FilterCount.account(householdMembers, scopeMode) > 0
    val display = loadingIndicator(figs.isNotEmpty() || manualFigs.isNotEmpty(), isLoading, errorText, minifigsFiltered)
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            // Search and "filter": account and view sit in the sheet, the key figures scroll along
            // with the grid. Not in the error state — without a list there is nothing to search.
            if (display != LoadingIndicator.ERROR) {
                SearchWithFilter(
                    value = search,
                    onValue = {
                        search = it
                        actions.setMinifigsQuery(it)
                    },
                    placeholder = stringResource(R.string.minifigs_search_placeholder),
                    activeFilter = FilterCount.account(householdMembers, scopeMode),
                    onFilter = { showFilter = true },
                    sorting = {
                        SortMenu(
                            options = FigureOrder.entries.map { it to stringResource(it.label()) },
                            chosen = partsState.order,
                            onChoice = actions::setMinifigsOrder,
                            default = FigureOrder.DEFAULT,
                        )
                    },
                    record = addText to add::open,
                    active = listOfNotNull(accountFilter(householdMembers, scopeMode) { onScopeChange(ScopeFilter.ALL) }),
                )
            }

            OfflineHint(partsState.minifigsOfflineStatus, outbox = outbox, onAgain = onRefresh)
            MinifigsContent(display, error, onRefresh, onAdd = add::open, onReset = {
                search = ""
                actions.setMinifigsQuery("")
                if (FilterCount.account(householdMembers, scopeMode) > 0) onScopeChange(ScopeFilter.ALL)
            }) {
                PullToRefreshBox(isRefreshing = isLoading, onRefresh = onRefresh) {
                    MinifigsGrid(uiState, gridState, imageLoader, onOpenDetail, actions)
                }
            }
        }

        // Like the gallery, parts and wishlist: no "+" in the error state, empty it stands in the image.
        if (!large && display != LoadingIndicator.ERROR && display != LoadingIndicator.EMPTY) {
            AddFab(
                addText,
                add::open,
                Modifier.align(Alignment.BottomEnd).padding(Spacing.large),
            )
        }
    }

    if (showFilter) MinifigsFilter(householdMembers, scopeMode, view, actions) { showFilter = false }

    if (add.open) MinifigEntryDialog(uiState, actions, add)

    // Deleted in the detail (ManualItemDetailScreen, showDeleteConfirm) — at
    // the same spot as for the set.
}

private fun FigureOrder.label(): Int = when (this) {
    FigureOrder.NAME -> R.string.parts_order_name
    FigureOrder.NUMBER -> R.string.minifigs_order_number
    FigureOrder.QUANTITY -> R.string.parts_order_quantity
}

/** Key figures, the manually entered figures, then the figures from sets. */
@Composable
private fun MinifigsGrid(
    uiState: FiguresState,
    gridState: LazyGridState,
    imageLoader: ImageLoader,
    onOpenDetail: (figNumber: String) -> Unit,
    actions: FiguresActions,
) {
    val partsState = uiState.figures
    val figs = partsState.minifigs
    val minifigStats = partsState.minifigStats
    val manualFigs = partsState.manualFigs ?: emptyList()
    val serverUrl = uiState.session.serverUrl
    val currency = uiState.session.currency
    val view = partsState.minifigsView
    // The figure whose detail is open next to it (wide window); its tile is marked.
    val chosen = LocalOpenDetail.current
    LazyVerticalGrid(
        columns = ReadableColumns(MINIFIG_COLUMN),
        state = gridState,
        // Space at the bottom for the entry button, otherwise it covers the last row.
        contentPadding = PaddingValues(
            start = Spacing.medium,
            top = Spacing.medium,
            end = Spacing.medium,
            bottom = FabSpace
        ),
        horizontalArrangement = Arrangement.spacedBy(Spacing.small),
        verticalArrangement = Arrangement.spacedBy(Spacing.small)
    ) {
        // Asked for the content, not the loaded page: the
        // numbers mean the whole collection, even during a search.
        if (minifigStats.types > 0 || minifigStats.totalQuantity > 0) {
            item(span = { GridItemSpan(maxLineSpan) }, key = "figs-stats") { MinifigsMetrics(minifigStats) }
        }
        if (partsState.metricsFetch is Load.Failure) {
            item(span = { GridItemSpan(maxLineSpan) }, key = "figs-metrics-failed") {
                PartialLoadFailed(partsState.metricsFetch, actions::retryMetrics)
            }
        }
        // Manual figures as a grid section — one continuous
        // scroll list instead of a fixed block above the grid (see PartsScreen).
        if (manualFigs.isNotEmpty()) {
            manualFigsSection(
                manualFigs,
                uiState.session,
                imageLoader,
                onOpenDetail,
                setsFollow = figs.isNotEmpty()
            )
        }
        // As with the parts: a table row spans the grid, the manual figures stay tiles (as in the web app).
        // Keyed by the server's grouping (trimmed lower-case number and source), which is unique: an index
        // would hand a row's state to another one after sorting or filtering.
        items(
            figs,
            key = { fig -> "${fig.figNumber.trim().lowercase()}_${fig.source}" },
            span = { if (view == ListView.TABLE) GridItemSpan(maxLineSpan) else GridItemSpan(1) },
            // A scrolled-out tile is reused only for a tile, never for a header or a table row.
            contentType = { if (view == ListView.TABLE) "fig-row" else "fig-tile" },
        ) { fig ->
            // BOTH views open the same dialog.
            val open = { actions.openSetItem(fig.figNumber) }
            Moved {
                if (view == ListView.TABLE) {
                    MinifigTableRow(fig, serverUrl, imageLoader, open)
                } else {
                    MinifigCard(
                        fig,
                        serverUrl,
                        imageLoader,
                        open,
                        picked = chosen == detailKey("fig", fig.figNumber)
                    )
                }
            }
        }
    }
}

/** Skeleton, error, empty (with entry) or no hits (with the way back) — otherwise [list]. */
@Composable
private fun MinifigsContent(
    display: LoadingIndicator,
    error: Load.Failure?,
    onRefresh: () -> Unit,
    onAdd: () -> Unit,
    onReset: () -> Unit,
    list: @Composable () -> Unit,
) {
    when (display) {
        LoadingIndicator.LOADING ->
            SkeletonRaster(ReadableColumns(MINIFIG_COLUMN), tileHeight = 196.dp)
        LoadingIndicator.ERROR -> StateHint {
            ErrorHint(error?.message?.sentence(), onRefresh, error?.kind, error?.action ?: ErrorAction.RETRY)
        }
        // Like the empty parts tab: sentence and action, no key figures next to "empty".
        LoadingIndicator.EMPTY -> StateHint {
            HintText(
                Icons.Default.Person,
                stringResource(R.string.minifigs_none),
                stringResource(R.string.minifigs_empty_text)
            )
            Button(onClick = onAdd) { Text(stringResource(R.string.minifigs_add)) }
        }
        LoadingIndicator.NO_HITS -> StateHint {
            NoHitsHint(stringResource(R.string.minifigs_no_results))
            OutlinedButton(onClick = onReset, colors = secondaryButtonColors(), border = secondaryButtonBorder()) {
                Text(stringResource(R.string.search_clear_all))
            }
        }
        LoadingIndicator.LIST -> list()
    }
}

/** The manually entered figures with their heading; the sets' heading follows if there are any. */
private fun LazyGridScope.manualFigsSection(
    manualFigs: List<ManualMinifigView>,
    session: PartsSessionUiState,
    imageLoader: ImageLoader,
    onOpenDetail: (figNumber: String) -> Unit,
    setsFollow: Boolean,
) {
    item(span = { GridItemSpan(maxLineSpan) }, key = "manual-header", contentType = "header") {
        SectionHeader(stringResource(R.string.minifigs_manual_section))
    }
    items(manualFigs, key = { "manual-${it.id ?: it.figNumber}" }, contentType = { "manual-fig" }) { fig ->
        Moved {
            ManualFigTile(
                fig = fig,
                serverUrl = session.serverUrl,
                imageLoader = imageLoader,
                currency = session.currency,
                onEdit = { onOpenDetail(fig.figNumber) },
            )
        }
    }
    if (setsFollow) {
        item(span = { GridItemSpan(maxLineSpan) }, key = "sets-header", contentType = "header") {
            SectionHeader(stringResource(R.string.minifigs_sets_section))
        }
    }
}

/** Account and view of the figures in the filter sheet. */
@Composable
private fun MinifigsFilter(
    householdMembers: List<MemberView>,
    scopeMode: String,
    view: ListView,
    actions: FiguresActions,
    onClose: () -> Unit
) {
    val onScopeChange: (String) -> Unit = { actions.setScope(ScopeFilter.View.MINIFIGS, it) }
    val reset: () -> Unit = { onScopeChange(ScopeFilter.ALL) }
    FilterSheetFrame(
        onClose = onClose,
        onReset = reset.takeIf { FilterCount.account(householdMembers, scopeMode) > 0 },
    ) {
        AccountFilterSection(householdMembers, scopeMode, onScopeChange)
        ViewSection(view) { actions.setMinifigsView(it) }
    }
}

/** The entry dialog for a figure, with the account's storage locations and default condition. */
@Composable
private fun MinifigEntryDialog(uiState: FiguresState, actions: FiguresActions, form: FormOpening<FigureEntry>) {
    val storageState = uiState.storage
    AddMinifigDialog(
        householdMembers = uiState.glance.householdMembers,
        defaultCondition = uiState.session.userDefaultCondition ?: Condition.NEW,
        onDismiss = form::close,
        // The SUPPLY of storage locations (not the occupied ones): on entry,
        // even an empty shelf should be offered as a choice.
        storageLocations = storageState.own.map { it.name },
        locationDefault = storageState.default?.name ?: "",
        start = form.start,
        problem = form.reason,
        onAdd = { entry ->
            form.close()
            actions.addMinifig(entry)
        }
    )
}
