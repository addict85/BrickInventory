package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.dataapi.share.SharedSetsPage
import ch.brickinventoryapp.dataapi.share.SharedSetsQuery
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.SetSort
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.Loaded
import ch.brickinventoryapp.share.ui.viewmodel.Paged
import ch.brickinventoryapp.ui.components.HintText
import ch.brickinventoryapp.ui.components.LocalOpenDetail
import ch.brickinventoryapp.ui.components.Moved
import ch.brickinventoryapp.ui.components.ReadableColumns
import ch.brickinventoryapp.ui.components.RowColumns
import ch.brickinventoryapp.ui.components.SkeletonRaster
import ch.brickinventoryapp.ui.components.SortMenu
import ch.brickinventoryapp.ui.components.StateHint
import ch.brickinventoryapp.ui.components.largeFont
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uiinventory.gallery.GalleryMetrics
import ch.brickinventoryapp.uiinventory.gallery.IMAGE_ASPECT_RATIO
import ch.brickinventoryapp.uiinventory.gallery.SetCard
import ch.brickinventoryapp.uiinventory.gallery.label
import ch.brickinventoryapp.uiinventory.ui.ActiveFilter
import ch.brickinventoryapp.uiinventory.ui.FilterChoice
import ch.brickinventoryapp.uiinventory.ui.FilterSection
import ch.brickinventoryapp.uiinventory.ui.FilterSheetFrame
import ch.brickinventoryapp.uiinventory.ui.SearchWithFilter

/** The gallery's state for a guest: the owner's filters, the sets so far and the counters. */
public data class GuestGalleryState(
    val query: SharedSetsQuery = SharedSetsQuery(),
    val sets: Paged<SharedSetsPage> = Paged(),
    val stats: Loaded<MetricsView> = Loaded(),
)

/** What the guest's gallery can do: look, filter, sort, load further. Nothing that records or changes. */
public class GuestGalleryActions(
    public val search: (String) -> Unit,
    public val theme: (String) -> Unit,
    public val sort: (SetSort) -> Unit,
    public val more: () -> Unit,
    public val refresh: () -> Unit,
    public val open: (String) -> Unit,
)

/**
 * The owner's gallery, read-only: search with the theme filter and the sort menu, the counters as first row and
 * the owner's set tiles, loading further at the end. No add button, no scanner and no account or storage filter.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun GuestGallery(
    state: GuestGalleryState,
    env: GuestEnv,
    actions: GuestGalleryActions,
    gridState: LazyGridState = rememberLazyGridState(),
) {
    var searchInput by remember(state.query.search) { mutableStateOf(state.query.search) }
    var showFilter by rememberSaveable { mutableStateOf(false) }
    val page = state.sets.value
    Column(Modifier.fillMaxSize()) {
        SearchWithFilter(
            value = searchInput,
            onValue = {
                searchInput = it
                actions.search(it)
            },
            placeholder = stringResource(R.string.gallery_search_placeholder),
            activeFilter = if (state.query.theme.isBlank()) 0 else 1,
            onFilter = { showFilter = true },
            active = listOfNotNull(state.query.theme.takeIf { it.isNotBlank() }?.let { ActiveFilter(it) { actions.theme("") } }),
            sorting = {
                // By price only where the share shows purchase prices, as on the web guest page.
                val sorts = SetSort.entries.filter { env.showPrices || it !in PRICE_SORTS }
                SortMenu(
                    options = sorts.map { it to it.label() },
                    chosen = state.query.sort,
                    onChoice = actions.sort,
                    default = SetSort.DEFAULT
                )
            },
        )
        val failure = state.sets.failure
        when {
            page == null && failure != null -> AreaFailure(failure, actions.refresh)
            page == null -> SkeletonRaster(ReadableColumns(160.dp), tileHeight = 252.dp, headerRow = true, imageRatio = IMAGE_ASPECT_RATIO)
            page.sets.isEmpty() && (searchInput.isNotBlank() || state.query.theme.isNotBlank()) -> NoHits(searchInput)
            // The owner's empty gallery offers add and scan; a guest only learns that there is nothing.
            page.sets.isEmpty() -> StateHint { HintText(Icons.Outlined.Inbox, stringResource(R.string.gallery_no_sets)) }
            else -> PullToRefreshBox(isRefreshing = state.sets.loading, onRefresh = actions.refresh, modifier = Modifier.fillMaxSize()) {
                GuestRaster(state, page, env, actions, gridState)
            }
        }
    }
    if (showFilter) {
        val themes = page?.themes.orEmpty()
        val theme = state.query.theme
        FilterSheetFrame(onClose = { showFilter = false }, resetOn = { actions.theme("") }.takeIf { theme.isNotBlank() }) {
            if (themes.isNotEmpty()) {
                FilterSection(stringResource(R.string.catalog_filter_theme)) {
                    FilterChoice(stringResource(R.string.catalog_all_themes), theme.isEmpty()) { if (theme.isNotEmpty()) actions.theme("") }
                    themes.forEach { t -> FilterChoice(t, theme == t) { actions.theme(if (theme == t) "" else t) } }
                }
            }
        }
    }
}

private val PRICE_SORTS = setOf(SetSort.PRICE_ASCENDING, SetSort.PRICE_DESCENDING)

/** The owner's grid: counters, then the tiles; list rows from one column or large font on, as for the owner. */
@Composable
private fun GuestRaster(
    state: GuestGalleryState,
    page: SharedSetsPage,
    env: GuestEnv,
    actions: GuestGalleryActions,
    gridState: LazyGridState,
) {
    val columns = ReadableColumns(160.dp)
    // The set whose detail is open next to the gallery is marked, as the owner's.
    val chosen = LocalOpenDetail.current
    BoxWithConstraints {
        val density = LocalDensity.current
        val singleColumn = with(columns) { density.count(maxWidth - Spacing.medium * 2, Spacing.small) } <= 1
        val row = largeFont() || singleColumn
        LazyVerticalGrid(
            columns = if (row) RowColumns else columns,
            state = gridState,
            modifier = Modifier.testTag("guest-sets"),
            contentPadding = PaddingValues(Spacing.medium),
            horizontalArrangement = Arrangement.spacedBy(Spacing.small),
            verticalArrangement = Arrangement.spacedBy(Spacing.small),
        ) {
            state.stats.value?.let { stats ->
                item(key = "gallery-stats", span = { GridItemSpan(maxLineSpan) }) { GalleryMetrics(stats) }
            }
            itemsIndexed(page.sets, key = { _, s -> s.setNumber }) { index, set ->
                Moved {
                    // The owner's tile shows only a market price (tileMarketPrice), never the purchase fallback.
                    SetCard(
                        set, env.serverUrl, env.imageLoader, actions.open, index, page.prices[set.setNumber], page.currency,
                        picked = set.setNumber == chosen, row = row,
                    )
                }
            }
            loadMore(state.sets.more, state.sets.loadingMore, page.sets.size, actions.more)
        }
    }
}
