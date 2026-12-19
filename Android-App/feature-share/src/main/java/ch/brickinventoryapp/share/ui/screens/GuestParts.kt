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
import ch.brickinventoryapp.dataapi.share.SharedPartsFacts
import ch.brickinventoryapp.dataapi.share.SharedPartsQuery
import ch.brickinventoryapp.model.data.SparePartChoice
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.Loaded
import ch.brickinventoryapp.share.ui.viewmodel.Paged
import ch.brickinventoryapp.ui.components.LocalOpenDetail
import ch.brickinventoryapp.ui.components.Moved
import ch.brickinventoryapp.ui.components.ReadableColumns
import ch.brickinventoryapp.ui.components.SkeletonRaster
import ch.brickinventoryapp.ui.components.SortMenu
import ch.brickinventoryapp.ui.components.categoryTranslator
import ch.brickinventoryapp.ui.components.colorTranslator
import ch.brickinventoryapp.ui.components.detailKey
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.colorFromHex
import ch.brickinventoryapp.uiinventory.parts.ManualPartTile
import ch.brickinventoryapp.uiinventory.parts.PART_COLUMN
import ch.brickinventoryapp.uiinventory.parts.PartCard
import ch.brickinventoryapp.uiinventory.parts.PartTableRow
import ch.brickinventoryapp.uiinventory.parts.PartsFilterEntry
import ch.brickinventoryapp.uiinventory.parts.PartsFilterRow
import ch.brickinventoryapp.uiinventory.parts.PartsMetrics
import ch.brickinventoryapp.uiinventory.parts.SectionHeader
import ch.brickinventoryapp.uiinventory.ui.ActiveFilter
import ch.brickinventoryapp.uiinventory.ui.FilterChoice
import ch.brickinventoryapp.uiinventory.ui.FilterSection
import ch.brickinventoryapp.uiinventory.ui.FilterSheetFrame
import ch.brickinventoryapp.uiinventory.ui.SearchWithFilter
import ch.brickinventoryapp.uiinventory.ui.ViewSection
import ch.brickinventoryapp.uistate.ListView

/** The parts tab's state for a guest. */
public data class GuestPartsState(
    val query: SharedPartsQuery = SharedPartsQuery(),
    val parts: Paged<SharePage<PartView>> = Paged(),
    val manual: Loaded<SharePage<ManualPartView>> = Loaded(),
    val facts: Loaded<SharedPartsFacts> = Loaded(),
)

/** What the guest's parts tab can do. */
// The parameter object that keeps the screen's signature short, as the owner's GalleryEvents.
@Suppress("LongParameterList")
public class GuestPartsActions(
    public val search: (String) -> Unit,
    public val color: (String) -> Unit,
    public val category: (String) -> Unit,
    public val spare: (SparePartChoice) -> Unit,
    public val order: (String) -> Unit,
    public val view: (ListView) -> Unit,
    public val more: () -> Unit,
    public val refresh: () -> Unit,
    public val open: (partNumber: String, colorId: Int) -> Unit,
    /** A single part opens the owner's page of a manual entry, a part from sets its sheet. */
    public val openManual: (partNumber: String, colorId: Int) -> Unit,
)

/** The owner's three orders, under their words on the wire. */
private val ORDERS =
    listOf("color" to R.string.parts_order_color, "name" to R.string.parts_order_name, "quantity" to R.string.parts_order_quantity)

/**
 * The owner's parts tab, read-only: search, filter sheet (spare parts, colour and category, view), sort, the
 * counters, the single parts as their own section and the parts from sets as tiles or table rows.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun GuestParts(
    state: GuestPartsState,
    env: GuestEnv,
    actions: GuestPartsActions,
    gridState: LazyGridState = rememberLazyGridState()
) {
    var searchInput by remember(state.query.search) { mutableStateOf(state.query.search) }
    var showFilter by rememberSaveable { mutableStateOf(false) }
    val colors = colorEntries(state.facts.value)
    val categories = categoryEntries(state.facts.value)
    val q = state.query
    val active = activeFilters(q, colors, categories, actions)
    Column(Modifier.fillMaxSize()) {
        SearchWithFilter(
            value = searchInput,
            onValue = {
                searchInput = it
                actions.search(it)
            },
            placeholder = stringResource(R.string.parts_search_placeholder),
            activeFilter = active.size,
            onFilter = { showFilter = true },
            sorting = {
                SortMenu(
                    options = ORDERS.map { (w, t) -> w to stringResource(t) },
                    chosen = q.order,
                    onChoice = actions.order,
                    default = "color"
                )
            },
            active = active,
        )
        val page = state.parts.value
        val failure = state.parts.failure
        val manual = state.manual.value?.rows.orEmpty()
        when {
            page == null && failure != null -> AreaFailure(failure, actions.refresh)
            page == null -> SkeletonRaster(ReadableColumns(PART_COLUMN), tileHeight = 164.dp, spacing = Spacing.small)
            page.rows.isEmpty() && manual.isEmpty() && (active.isNotEmpty() || searchInput.isNotBlank()) -> NoHits(searchInput)
            else -> PullToRefreshBox(isRefreshing = state.parts.loading, onRefresh = actions.refresh, modifier = Modifier.fillMaxSize()) {
                PartsGrid(state, page, manual, env, actions, gridState)
            }
        }
    }
    if (showFilter) PartsSheet(q, colors, categories, actions, reset = active.isNotEmpty()) { showFilter = false }
}

/** The owner's active filters of the parts as chips, each removable on its own. */
@Composable
private fun activeFilters(
    q: SharedPartsQuery,
    colors: List<PartsFilterEntry>,
    categories: List<PartsFilterEntry>,
    actions: GuestPartsActions,
): List<ActiveFilter> = listOfNotNull(
    spareText(q.spare)?.let { ActiveFilter(stringResource(it)) { actions.spare(SparePartChoice.ALL) } },
    q.color.takeIf { it.isNotBlank() }?.let { c ->
        ActiveFilter(colors.firstOrNull { it.value == c }?.text ?: c) { actions.color("") }
    },
    q.category.takeIf { it.isNotBlank() }?.let { c ->
        ActiveFilter(categories.firstOrNull { it.value == c }?.text ?: c) { actions.category("") }
    },
)

/** The owner's filter sheet of the parts without account and storage: spare parts, colour and category, view. */
@Composable
private fun PartsSheet(
    q: SharedPartsQuery,
    colors: List<PartsFilterEntry>,
    categories: List<PartsFilterEntry>,
    actions: GuestPartsActions,
    reset: Boolean,
    onClose: () -> Unit,
) {
    FilterSheetFrame(
        onClose = onClose,
        resetOn = {
            if (q.spare != SparePartChoice.ALL) actions.spare(SparePartChoice.ALL)
            if (q.color.isNotBlank()) actions.color("")
            if (q.category.isNotBlank()) actions.category("")
        }.takeIf { reset }
    ) {
        FilterSection(stringResource(R.string.filter_section_spare)) {
            for ((value, text) in listOf(
                SparePartChoice.ALL to R.string.parts_filter_all,
                SparePartChoice.WITHOUT to R.string.parts_filter_no_spare,
                SparePartChoice.ONLY to R.string.parts_filter_spare,
            )) {
                FilterChoice(stringResource(text), q.spare == value) { actions.spare(value) }
            }
        }
        if (colors.isNotEmpty() || categories.isNotEmpty()) {
            FilterSection(stringResource(R.string.filter_section_color_category)) {
                PartsFilterRow(colors, categories, q.color, q.category, onColor = actions.color, onCategory = actions.category)
            }
        }
        ViewSection(if (q.withSets) ListView.TABLE else ListView.CARDS, actions.view)
    }
}

private fun spareText(spare: SparePartChoice) = when (spare) {
    SparePartChoice.ALL -> null
    SparePartChoice.WITHOUT -> R.string.parts_filter_no_spare
    SparePartChoice.ONLY -> R.string.parts_filter_spare
}

@Composable
private fun colorEntries(facts: SharedPartsFacts?): List<PartsFilterEntry> {
    val color = colorTranslator()
    return remember(facts, color) {
        facts?.colors.orEmpty().mapNotNull { f ->
            f.colorName?.takeIf { it.isNotBlank() }?.let { PartsFilterEntry(it, color(it), f.uniqueParts, colorFromHex(f.colorHex)) }
        }
    }
}

@Composable
private fun categoryEntries(facts: SharedPartsFacts?): List<PartsFilterEntry> {
    val text = categoryTranslator()
    return remember(facts, text) {
        facts?.categories.orEmpty().mapNotNull { k ->
            k.categoryName?.takeIf { it.isNotBlank() }?.let { PartsFilterEntry(it, text(k.label ?: it), k.uniqueParts) }
        }
    }
}

/** Counters, the single parts, then the parts from sets; as the owner's grid, with the same keys. */
@Composable
private fun PartsGrid(
    state: GuestPartsState,
    page: SharePage<PartView>,
    manual: List<ManualPartView>,
    env: GuestEnv,
    actions: GuestPartsActions,
    gridState: LazyGridState,
) {
    val distinct = remember(page.rows) { page.rows.distinctBy { "${it.partNumber}-${it.colorId}" } }
    // The part whose detail is open next to it (wide window); its tile is marked, as the owner's.
    val chosen = LocalOpenDetail.current
    val table = state.query.withSets
    LazyVerticalGrid(
        state = gridState,
        columns = ReadableColumns(PART_COLUMN),
        modifier = Modifier.testTag("guest-parts"),
        contentPadding = PaddingValues(Spacing.medium),
        horizontalArrangement = Arrangement.spacedBy(Spacing.small),
        verticalArrangement = Arrangement.spacedBy(Spacing.small),
    ) {
        state.facts.value?.stats?.let { stats -> item(span = { GridItemSpan(maxLineSpan) }, key = "parts-stats") { PartsMetrics(stats) } }
        if (manual.isNotEmpty()) {
            item(
                span = { GridItemSpan(maxLineSpan) },
                key = "manual-header",
                contentType = "header",
            ) { SectionHeader(stringResource(R.string.parts_manual_section)) }
            items(manual, key = { "manual-${it.id}" }, contentType = { "manual-part" }) { part ->
                Moved {
                    ManualPartTile(
                        part,
                        env.serverUrl,
                        env.imageLoader,
                        env.currency
                    ) { actions.openManual(part.partNumber, part.colorId) }
                }
            }
            if (distinct.isNotEmpty()) {
                item(
                    span = { GridItemSpan(maxLineSpan) },
                    key = "sets-header",
                    contentType = "header",
                ) { SectionHeader(stringResource(R.string.parts_sets_section)) }
            }
        }
        items(
            distinct,
            key = { "${it.partNumber}-${it.colorId}" },
            span = { if (table) GridItemSpan(maxLineSpan) else GridItemSpan(1) },
            // A scrolled-out tile is reused only for a tile, never for a header or a table row.
            contentType = { if (table) "part-row" else "part-tile" },
        ) { part ->
            val open = { actions.open(part.partNumber, part.colorId) }
            Moved {
                if (table) {
                    PartTableRow(part, env.serverUrl, env.imageLoader, open)
                } else {
                    PartCard(
                        part,
                        env.serverUrl,
                        env.imageLoader,
                        open,
                        picked = chosen == detailKey("part", part.partNumber, part.colorId)
                    )
                }
            }
        }
        loadMore(state.parts.more, state.parts.loadingMore, page.rows.size, actions.more)
    }
}
