package ch.brickinventoryapp.parts.ui.screens

import androidx.activity.compose.ReportDrawnWhen
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.res.vectorResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.data.SparePartChoice
import ch.brickinventoryapp.model.domain.CategoryChoice
import ch.brickinventoryapp.model.domain.ColorPicker
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.LocationView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.PartEntry
import ch.brickinventoryapp.parts.ui.PartsSessionUiState
import ch.brickinventoryapp.parts.ui.PartsUiState
import ch.brickinventoryapp.parts.ui.viewmodel.PartsActions
import ch.brickinventoryapp.parts.ui.viewmodel.PartsViewModel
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
import ch.brickinventoryapp.ui.components.StateHint
import ch.brickinventoryapp.ui.components.categoryTranslator
import ch.brickinventoryapp.ui.components.colorTranslator
import ch.brickinventoryapp.ui.components.detailKey
import ch.brickinventoryapp.ui.components.largeFont
import ch.brickinventoryapp.ui.components.rememberFormOpening
import ch.brickinventoryapp.ui.components.rememberTypedText
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.loadingIndicator
import ch.brickinventoryapp.ui.sentence
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.colorFromHex
import ch.brickinventoryapp.uiinventory.parts.ManualPartTile
import ch.brickinventoryapp.uiinventory.parts.PART_COLUMN
import ch.brickinventoryapp.uiinventory.parts.PartCard
import ch.brickinventoryapp.uiinventory.parts.PartTableRow
import ch.brickinventoryapp.uiinventory.parts.PartsFilterEntry
import ch.brickinventoryapp.uiinventory.parts.PartsMetrics
import ch.brickinventoryapp.uiinventory.parts.SectionHeader
import ch.brickinventoryapp.uiinventory.ui.SearchWithFilter
import ch.brickinventoryapp.uistate.ListView
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.OutboxNotice
import ch.brickinventoryapp.uistate.Returned
import ch.brickinventoryapp.uistate.errorAction
import ch.brickinventoryapp.uistate.errorKind
import ch.brickinventoryapp.uistate.loading
import coil3.ImageLoader

/** What the parts tab shows; the route collects it from the flows. */
internal data class PartsState(
    val state: PartsSessionUiState,
    val glance: ScopeUiState,
    val partsState: PartsUiState,
    val storageState: StorageUiState,
    /** An entry the server refused, for the form it came from. */
    val returned: Returned<PartEntry>? = null,
)

/** The parts tab at the navigation destination: passes state and actions to [PartsScreen]. */
@Composable
public fun PartsRoute(
    vm: PartsViewModel,
    imageLoader: ImageLoader,
    onOpenDetail: (partNumber: String, colorId: Int) -> Unit = { _, _ -> },
    gridState: LazyGridState = rememberLazyGridState(),
    /** The scaffold's outbox, named by the offline hint (Tab hands it over). */
    outbox: OutboxNotice = OutboxNotice.None,
) {
    val state by vm.state.collectAsStateWithLifecycle()
    val glance by vm.viewport.collectAsStateWithLifecycle()
    val partsState by vm.partsState.collectAsStateWithLifecycle()
    val storageState by vm.storageState.collectAsStateWithLifecycle()
    val returned by vm.returned.collectAsStateWithLifecycle()
    // Fully drawn once both lists are back (manualParts is null until then), sorted, and drawn.
    ReportDrawnWhen { partsState.manualParts != null && (partsState.parts.isNotEmpty() || !partsState.partsFetch.loading) }
    PartsScreen(PartsState(state, glance, partsState, storageState, returned), vm, imageLoader, onOpenDetail, gridState, outbox)
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun PartsScreen(
    uiState: PartsState,
    actions: PartsActions,
    imageLoader: ImageLoader,
    /**
     * Opens the detail view of a manually entered part. Stays a parameter,
     * because only the navigation graph knows the NavController.
     */
    onOpenDetail: (partNumber: String, colorId: Int) -> Unit = { _, _ -> },
    /**
     * The list's scroll state. Comes from outside, because the destination is left when the detail view opens
     * and is recomposed afterward — a `rememberLazyGridState()` in here would be reset, and the list would
     * jump to the top.
     */
    gridState: LazyGridState = rememberLazyGridState(),
    outbox: OutboxNotice = OutboxNotice.None,
) {
    val partsState = uiState.partsState
    val storageState = uiState.storageState
    val parts = partsState.parts
    val isLoading = partsState.partsFetch.loading
    val errorText = (partsState.partsFetch as? Load.Failure)?.message?.sentence()
    val filter = rememberPartsFilter(partsState, uiState.glance, storageState, actions)

    // Refreshing keeps the search text — otherwise the list would jump to the whole
    // stock while the field kept showing the text. As in the gallery (onRefresh =
    // loadSets()).
    val onRefresh: () -> Unit = { actions.loadParts() }

    // The field shows what is in the state (TypedText), no `rememberSaveable`: the text lives in the ViewModel, and after navigating back
    // the field should match the list's actual filter, not its own
    // memory.
    var searchQuery by rememberTypedText(partsState.filter.search)
    val add = rememberFormOpening(uiState.returned, actions::returnedTaken)
    var showFilter by rememberSaveable { mutableStateOf(false) }
    // From large font on, "Erfassen" stands in the button row below the search (SearchWithFilter).
    val large = largeFont()
    val addText = stringResource(R.string.parts_add)
    val display = loadingIndicator(
        parts.isNotEmpty() || !partsState.manualParts.isNullOrEmpty(),
        isLoading,
        errorText,
        searchQuery.isNotBlank() || filter.activeCount() > 0
    )
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            // Search and "filter": account, storage location, spare parts, color, category
            // and the view sit in the sheet, the key figures scroll along with the grid.
            // In the error state neither search nor filter — without a list there is nothing to search.
            if (display != LoadingIndicator.ERROR) {
                SearchWithFilter(
                    value = searchQuery,
                    onValue = {
                        searchQuery = it
                        actions.setPartsQuery(it)
                    },
                    placeholder = stringResource(R.string.parts_search_placeholder),
                    activeFilter = filter.activeCount(),
                    onFilter = { showFilter = true },
                    sorting = { PartsSorting(partsState.filter.order, actions::setPartsOrder) },
                    record = addText to add::open,
                    active = partsFilterChips(filter),
                )
            }

            OfflineHint(partsState.partsOfflineStatus, outbox = outbox, onAgain = onRefresh)
            // One instance while its inputs stay: a new one per list change made every tile's click lambda new,
            // and every visible tile recomposed for a single changed part.
            val tiles = remember(uiState.state, imageLoader, onOpenDetail, actions) {
                PartTiles(uiState.state, imageLoader, onOpenDetail, actions)
            }
            PartsContent(
                display,
                partsState,
                errorText,
                onRefresh,
                onReset = {
                    searchQuery = ""
                    actions.setPartsQuery("")
                    filter.reset()
                },
                onAdd = add::open
            ) {
                PullToRefreshBox(isRefreshing = isLoading && parts.isNotEmpty(), onRefresh = onRefresh) {
                    PartsGrid(partsState, gridState, tiles)
                }
            }
        }

        // One rule for all tabs (like gallery and wishlist): no "+" in the error state,
        // and empty, the button already stands in the middle of the image.
        if (!large && display != LoadingIndicator.ERROR && display != LoadingIndicator.EMPTY) {
            AddFab(
                addText,
                add::open,
                Modifier.align(Alignment.BottomEnd).padding(Spacing.large),
            )
        }
    }

    if (showFilter) PartsFilterSheet(filter, onClose = { showFilter = false })

    if (add.open) PartEntryDialog(uiState, actions, add)

    // Deleted in the detail (ManualItemDetailScreen, showDeleteConfirm), not on
    // the tile.
}

/** The entry dialog for a single part, with the account's storage locations and default condition. */
@Composable
private fun PartEntryDialog(uiState: PartsState, actions: PartsActions, form: FormOpening<PartEntry>) {
    val storageState = uiState.storageState
    AddPartDialog(
        householdMembers = uiState.glance.householdMembers,
        colors = uiState.partsState.partsColors,
        onDismiss = form::close,
        // The SUPPLY of storage locations (not the occupied ones): on entry,
        // even an empty shelf should be offered as a choice.
        storageLocations = storageState.own.map { it.name },
        locationDefault = storageState.default?.name ?: "",
        start = form.start,
        problem = form.reason,
        onAdd = { entry ->
            form.close()
            actions.addPart(entry)
        },
        defaultCondition = uiState.state.userDefaultCondition ?: Condition.NEW
    )
}

/** Skeleton, error, no hits (with the way back) or empty — otherwise [list]. */
@Composable
private fun PartsContent(
    display: LoadingIndicator,
    partsState: PartsUiState,
    errorText: String?,
    onRefresh: () -> Unit,
    onReset: () -> Unit,
    onAdd: () -> Unit,
    list: @Composable () -> Unit,
) {
    val stats = partsState.partsStats
    when (display) {
        LoadingIndicator.LOADING -> SkeletonRaster(ReadableColumns(PART_COLUMN), tileHeight = 164.dp, spacing = Spacing.small)
        LoadingIndicator.ERROR -> StateHint {
            ErrorHint(errorText, onRefresh, partsState.partsFetch.errorKind, partsState.partsFetch.errorAction)
        }
        LoadingIndicator.NO_HITS -> {
            // The key figures mean the whole collection; without a hit, the way back remains.
            if (stats != null) Box(Modifier.padding(Spacing.medium)) { PartsMetrics(stats) }
            StateHint {
                NoHitsHint()
                OutlinedButton(onClick = onReset, colors = secondaryButtonColors(), border = secondaryButtonBorder()) {
                    Text(stringResource(R.string.search_clear_all))
                }
            }
        }
        // Empty without key figures: "82 Stück" next to "Keine Teile" contradicted itself.
        LoadingIndicator.EMPTY -> StateHint {
            HintText(
                ImageVector.vectorResource(R.drawable.ic_parts_bricks),
                stringResource(R.string.parts_none),
                stringResource(R.string.parts_empty_text)
            )
            Button(onClick = onAdd) { Text(stringResource(R.string.parts_add)) }
        }
        else -> list()
    }
}

/** How a part becomes a tile or a table row, and where tapping it leads. */
private class PartTiles(
    val state: PartsSessionUiState,
    val imageLoader: ImageLoader,
    val onOpenDetail: (partNumber: String, colorId: Int) -> Unit,
    val actions: PartsActions,
)

/** Key figures, the manually entered parts, then the parts from sets (unique per part and color, see unique()). */
@Composable
private fun PartsGrid(partsState: PartsUiState, gridState: LazyGridState, tiles: PartTiles) {
    val parts = partsState.parts
    val stats = partsState.partsStats
    val manualParts = partsState.manualParts ?: emptyList()
    // The part whose detail is open next to it (wide window); its tile is marked.
    val chosen = LocalOpenDetail.current
    val view = partsState.filter.view
    val serverUrl = tiles.state.serverUrl
    val imageLoader = tiles.imageLoader
    LazyVerticalGrid(
        state = gridState,
        columns = ReadableColumns(PART_COLUMN),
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
        if (stats != null) {
            item(span = { GridItemSpan(maxLineSpan) }, key = "parts-stats", contentType = "stats") { PartsMetrics(stats) }
        }
        if (partsState.extrasFetch is Load.Failure) {
            item(span = { GridItemSpan(maxLineSpan) }, key = "parts-extras-failed", contentType = "hint") {
                PartialLoadFailed(partsState.extrasFetch, tiles.actions::retryExtras)
            }
        }
        // Manually entered parts as a grid section instead of in a FlowRow above the grid:
        // this way everything scrolls as one list, not just the set part.
        if (manualParts.isNotEmpty()) manualPartsSection(manualParts, tiles, setsFollow = parts.isNotEmpty())
        // A table row spans the grid (maxLineSpan) in the same container, so scroll position and the manual
        // section exist once; the manual entries stay tiles, as in the web app. contentType: a scrolled-out
        // tile is reused only for a tile, never for a header or a table row.
        items(
            parts,
            key = { "${it.partNumber}-${it.colorId}" },
            span = { if (view == ListView.TABLE) GridItemSpan(maxLineSpan) else GridItemSpan(1) },
            contentType = { if (view == ListView.TABLE) "part-row" else "part-tile" },
        ) { part ->
            // BOTH views open the same dialog — one
            // view must not be able to do what the other cannot.
            val open = { tiles.actions.openSetItem(part.partNumber, part.colorId) }
            Moved {
                if (view == ListView.TABLE) {
                    PartTableRow(part, serverUrl, imageLoader, open)
                } else {
                    PartCard(
                        part,
                        serverUrl,
                        imageLoader,
                        open,
                        picked = chosen == detailKey("part", part.partNumber, part.colorId)
                    )
                }
            }
        }
        if (partsState.partsFetch.loading) {
            // A fixed key as for the headers above — reasoning in
            // GalleryScreen.kt.
            item(key = "parts-loading-more", span = { GridItemSpan(maxLineSpan) }, contentType = "loading") {
                Box(Modifier.fillMaxWidth().padding(Spacing.large), Alignment.Center) {
                    CircularProgressIndicator(Modifier.size(24.dp))
                }
            }
        }
    }
}

/** The manually entered parts with their heading; the sets' heading follows if there are any. */
private fun LazyGridScope.manualPartsSection(manualParts: List<ManualPartView>, tiles: PartTiles, setsFollow: Boolean) {
    item(span = { GridItemSpan(maxLineSpan) }, key = "manual-header", contentType = "header") {
        SectionHeader(stringResource(R.string.parts_manual_section))
    }
    items(manualParts, key = { "manual-${it.id ?: "${it.partNumber}-${it.colorId}"}" }, contentType = { "manual-part" }) { part ->
        Moved {
            ManualPartTile(
                part = part,
                serverUrl = tiles.state.serverUrl,
                imageLoader = tiles.imageLoader,
                currency = tiles.state.currency,
                onEdit = { tiles.onOpenDetail(part.partNumber, part.colorId) },
            )
        }
    }
    if (setsFollow) {
        item(span = { GridItemSpan(maxLineSpan) }, key = "sets-header", contentType = "header") {
            SectionHeader(stringResource(R.string.parts_sets_section))
        }
    }
}

/**
 * The parts' filter as the sheet and the chips see it: account, storage location, spare parts,
 * color and category. The color and category lists are converted to the shared shape here: the
 * two answers carry different field names, everything else is the same.
 */
@Suppress(
    "LongParameterList"
) // The parameter object that keeps the screen's signature short; splitting it would bring the loose values back.
internal class PartsFilterContext(
    val partsState: PartsUiState,
    val members: List<MemberView>,
    val account: String,
    val locations: List<LocationView>,
    val storage: String,
    val colors: List<PartsFilterEntry>,
    val categories: List<PartsFilterEntry>,
    val actions: PartsActions,
) {
    fun onAccount(value: String) = actions.setScope(ScopeFilter.View.PARTS, value)
    fun onStorage(value: String) = actions.setStorageFilter(ScopeFilter.View.PARTS, value)

    fun activeCount(): Int = FilterCount.parts(
        members,
        account,
        storage,
        partsState.filter.spare,
        partsState.filter.color,
        partsState.filter.category
    )

    /** Resets only what deviates: every change reloads the list. */
    fun reset() {
        if (FilterCount.account(members, account) > 0) onAccount(ScopeFilter.ALL)
        if (FilterCount.storage(storage) > 0) onStorage("")
        if (partsState.filter.spare != SparePartChoice.ALL) actions.setPartsSpare(SparePartChoice.ALL)
        if (partsState.filter.color != ColorPicker.All) actions.setPartsColorFilter(ColorPicker.All)
        if (partsState.filter.category != CategoryChoice.All) actions.setPartsCategoryFilter(CategoryChoice.All)
    }
}

/** Color and category — the web app's two filter lists (`public/js/parts-filter.js`, loadPartsFilters). */
@Composable
private fun rememberPartsFilter(
    partsState: PartsUiState,
    glance: ScopeUiState,
    storageState: StorageUiState,
    actions: PartsActions,
): PartsFilterContext {
    val color = colorTranslator()
    val colorEntries = remember(partsState.partsFilterColors, color) {
        partsState.partsFilterColors.mapNotNull { f ->
            f.colorName?.takeIf { it.isNotBlank() }?.let { name ->
                PartsFilterEntry(
                    value = name,
                    text = color(name),
                    count = f.uniqueParts,
                    color = colorFromHex(f.colorHex),
                )
            }
        }
    }
    val categoryText = categoryTranslator()
    val categoryEntries = remember(partsState.partsCategories, categoryText) {
        partsState.partsCategories.mapNotNull { k ->
            k.categoryName?.takeIf { it.isNotBlank() }?.let { value ->
                PartsFilterEntry(value = value, text = categoryText(k.label ?: value), count = k.uniqueParts)
            }
        }
    }
    return PartsFilterContext(
        partsState = partsState,
        members = glance.householdMembers,
        account = glance.scopeModes[ScopeFilter.View.PARTS] ?: ScopeFilter.ALL,
        locations = storageState.locations,
        storage = storageState.modes[ScopeFilter.View.PARTS] ?: "",
        colors = colorEntries,
        categories = categoryEntries,
        actions = actions,
    )
}
