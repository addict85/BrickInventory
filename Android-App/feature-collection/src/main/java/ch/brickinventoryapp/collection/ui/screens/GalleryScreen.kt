package ch.brickinventoryapp.collection.ui.screens

import androidx.activity.compose.ReportDrawnWhen
import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.collection.ui.BarcodeUiState
import ch.brickinventoryapp.collection.ui.GalleryDisplay
import ch.brickinventoryapp.collection.ui.GalleryUiState
import ch.brickinventoryapp.collection.ui.galleryDisplay
import ch.brickinventoryapp.collection.ui.viewmodel.EntryViewModel
import ch.brickinventoryapp.collection.ui.viewmodel.GalleryViewModel
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.CatalogSetView
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.SetSort
import ch.brickinventoryapp.model.domain.TilePrice
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.components.AddFab
import ch.brickinventoryapp.ui.components.BarcodeSymbol
import ch.brickinventoryapp.ui.components.ButtonStack
import ch.brickinventoryapp.ui.components.ErrorHint
import ch.brickinventoryapp.ui.components.FabSpace
import ch.brickinventoryapp.ui.components.LocalOpenDetail
import ch.brickinventoryapp.ui.components.Moved
import ch.brickinventoryapp.ui.components.NoHitsForSearch
import ch.brickinventoryapp.ui.components.OfflineHint
import ch.brickinventoryapp.ui.components.ReadableColumns
import ch.brickinventoryapp.ui.components.RowColumns
import ch.brickinventoryapp.ui.components.SkeletonRaster
import ch.brickinventoryapp.ui.components.SortMenu
import ch.brickinventoryapp.ui.components.UndoMessage
import ch.brickinventoryapp.ui.components.largeFont
import ch.brickinventoryapp.ui.components.rememberFormOpening
import ch.brickinventoryapp.ui.components.rememberTabletopFold
import ch.brickinventoryapp.ui.components.rememberTypedText
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.sentence
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uiinventory.gallery.GalleryHint
import ch.brickinventoryapp.uiinventory.gallery.GalleryMetrics
import ch.brickinventoryapp.uiinventory.gallery.IMAGE_ASPECT_RATIO
import ch.brickinventoryapp.uiinventory.gallery.SetCard
import ch.brickinventoryapp.uiinventory.gallery.label
import ch.brickinventoryapp.uiinventory.ui.ActiveFilter
import ch.brickinventoryapp.uiinventory.ui.SearchWithFilter
import ch.brickinventoryapp.uiinventory.ui.accountFilter
import ch.brickinventoryapp.uiinventory.ui.storageFilter
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.OutboxNotice
import ch.brickinventoryapp.uistate.errorAction
import ch.brickinventoryapp.uistate.errorKind
import ch.brickinventoryapp.uistate.errorMessage
import ch.brickinventoryapp.uistate.loading
import coil3.ImageLoader

/** What the gallery shows; the route gathers it from the ViewModels' flows. */
internal data class GalleryState(
    val app: AppUiState,
    val glance: ScopeUiState,
    val gallery: GalleryUiState,
    val prices: Map<String, TilePrice>,
    val barcode: BarcodeUiState,
    val storage: StorageUiState,
)

/** What the gallery triggers; the route wires it to GalleryViewModel and EntryViewModel. */
@Suppress(
    "LongParameterList"
) // The parameter object that keeps the screen's signature short; splitting it would bring the loose values back.
internal class GalleryEvents(
    val search: (String) -> Unit,
    val theme: (String) -> Unit,
    val sorting: (SetSort) -> Unit,
    val account: (String) -> Unit,
    val storageLocation: (String) -> Unit,
    val refresh: () -> Unit,
    val setRecord: (EntryRequest) -> Unit,
    val manualEntryAcknowledged: () -> Unit,
    /** Catalog sets for what is typed in the add dialog; without, it takes numbers only. */
    val suggest: (suspend (String) -> List<CatalogSetView>)? = null,
    val searchFocused: () -> Unit = {},
)

/** "deleted" with "Undo" for the gallery's pending deletion; the timing lives in [UndoMessage]. */
@Composable
internal fun GalleryUndoRoute(vm: GalleryViewModel, snackbarHostState: SnackbarHostState) {
    val marked by vm.marked.collectAsStateWithLifecycle()
    UndoMessage(
        marked,
        stringResource(R.string.vm_set_deleted, marked?.name.orEmpty()),
        snackbarHostState,
        vm::undo,
        vm::executeDelete
    )
}

/** The gallery at the navigation destination: gathers the flows and passes state and events on. */
@Composable
public fun GalleryRoute(
    vm: GalleryViewModel,
    /** This destination's entry flow; the graph binds it to its entry. */
    entryVm: EntryViewModel,
    imageLoader: ImageLoader,
    /** Open the barcode scanner — only the graph knows the NavController. */
    onScanBarcode: () -> Unit,
    /** Clicking a set, likewise. */
    onSetClick: (String) -> Unit,
    /** Scroll state from outside, so it survives the trip to the detail view. */
    gridState: LazyGridState = rememberLazyGridState(),
    /** The scanner for the search field (the scan next to the filter), not for adding. */
    onSearchBarcode: () -> Unit = {},
    /** The scaffold's outbox, named by the offline hint (Tab hands it over). */
    outbox: OutboxNotice = OutboxNotice.None,
) {
    val state by vm.state.collectAsStateWithLifecycle()
    val glance by vm.viewport.collectAsStateWithLifecycle()
    // Its own flow for the gallery: paging, searching and refetching only change
    // THIS state (see GalleryUiState).
    val gallery by vm.galleryState.collectAsStateWithLifecycle()
    // Fully drawn once tiles stand or the loaded list is empty: the start benchmark measures time to full
    // display up to here, and an empty collection draws its first steps instead of tiles.
    ReportDrawnWhen { gallery.sets.isNotEmpty() || gallery.fetch is Load.Data }
    val prices by vm.prices.collectAsStateWithLifecycle()
    val barcodeState by entryVm.barcodeState.collectAsStateWithLifecycle()
    val storageState by vm.storageState.collectAsStateWithLifecycle()
    val events = remember(vm, entryVm) {
        GalleryEvents(
            search = vm::setGalleryQuery,
            theme = vm::setGalleryTheme,
            sorting = vm::setGallerySort,
            account = { vm.setScope(ScopeFilter.View.GALLERY, it) },
            storageLocation = { vm.setStorageFilter(ScopeFilter.View.GALLERY, it) },
            // The filter lists too: otherwise they'd only load on start.
            refresh = vm::refresh,
            setRecord = entryVm::addSet,
            manualEntryAcknowledged = { entryVm.acknowledgeManualEntry() },
            suggest = entryVm::suggestSets,
            searchFocused = entryVm::searchFocused,
        )
    }
    GalleryScreen(
        uiState = GalleryState(state, glance, gallery, prices, barcodeState, storageState),
        events = events,
        imageLoader = imageLoader,
        onScanBarcode = onScanBarcode,
        onSearchBarcode = onSearchBarcode,
        onSetClick = onSetClick,
        gridState = gridState,
        outbox = outbox,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun GalleryScreen(
    uiState: GalleryState,
    events: GalleryEvents,
    imageLoader: ImageLoader,
    onScanBarcode: () -> Unit,
    onSetClick: (String) -> Unit,
    gridState: LazyGridState = rememberLazyGridState(),
    onSearchBarcode: () -> Unit = {},
    outbox: OutboxNotice = OutboxNotice.None,
) {
    val gallery = uiState.gallery
    // An unsuccessful scan and a refused entry open the form by themselves, with what was read or typed.
    val add = rememberFormOpening(uiState.barcode.manual, events.manualEntryAcknowledged)
    var showAddMenu by rememberSaveable { mutableStateOf(false) }

    // The scan for the search found no number: typing goes on in the field the scan was started from.
    val searchFocus = remember { FocusRequester() }
    LaunchedEffect(uiState.barcode.focusSearch) {
        if (uiState.barcode.focusSearch) {
            // Without a collection there is no search field, and requestFocus throws.
            catchUnlessCancelled { searchFocus.requestFocus() }
            events.searchFocused()
        }
    }
    // The input field holds its own text (typing stays smooth); the
    // debouncing and the fetch live in the ViewModel, because the
    // filter generation also lives there. If the value changes from outside (sign-in,
    // reset), the field follows (TypedText).
    var searchInput by rememberTypedText(gallery.galleryQuery)
    var showFilter by rememberSaveable { mutableStateOf(false) }

    // No local filtering and no theme list from `sets`: the screen shows what the
    // server delivered — a second search here would know neither year nor sorting,
    // and the themes would come from the loaded page instead of the whole inventory.

    val filtered = searchInput.isNotBlank() || uiState.activeFilters() > 0
    val display = galleryDisplay(gallery, filtered)
    // From large font size on, Add sits in the button row below the search (SearchWithFilter).
    val large = largeFont()
    val addText = stringResource(R.string.gallery_add_set)
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            // Search and one button for everything else: account, storage location, theme and
            // sorting live in the sheet; the figures scroll with the grid. The FAB below asks
            // manual or scan, so only ONE button floats at the bottom. Not in the error state:
            // without a collection there's nothing to search. Unless a filter is on: another account's sets may
            // be what cannot be loaded (offline), and taking the filter back leads to the own ones.
            if (filtered || (display != GalleryDisplay.ERROR && display != GalleryDisplay.EMPTY)) {
                GallerySearch(
                    uiState,
                    events,
                    SearchText(searchInput, searchFocus) { searchInput = it },
                    onSearchBarcode,
                    onFilter = { showFilter = true },
                    record = addText to add::open,
                )
            }

            OfflineHint(gallery.offlineStatus, outbox = outbox, onAgain = events.refresh)
            // The drag spinner only over a list: on the first load the
            // skeleton already shows that something is coming, two loading indicators stacked felt restless.
            PullToRefreshBox(
                isRefreshing = gallery.fetch.loading && display == GalleryDisplay.LIST,
                onRefresh = events.refresh,
                modifier = Modifier.fillMaxSize()
            ) {
                GalleryContent(
                    display,
                    uiState,
                    searchInput,
                    onRefresh = events.refresh,
                    onReset = {
                        searchInput = ""
                        events.search("")
                        uiState.resetFilters(events)
                    },
                    empty = { GalleryEmpty(onAdd = add::open, onScanBarcode, admin = uiState.app.isAdmin) },
                ) { GalleryRaster(uiState, imageLoader, gridState, onSetClick) }
            }
        }

        // Add only once the collection is there: in the error state, attention belongs to the
        // reason and "Try again", not a button that would go nowhere.
        // Not empty either: the empty message itself offers Add and Scan.
        if (!large && display != GalleryDisplay.ERROR && display != GalleryDisplay.EMPTY) {
            Box(
                Modifier.align(Alignment.BottomEnd).padding(Spacing.large),
            ) {
                AddFab(addText, { showAddMenu = true })
                // The FAB is the one entry point for capture; it asks manual or scan
                // instead of floating a second button next to the search field.
                DropdownMenu(showAddMenu, { showAddMenu = false }) {
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.gallery_add_manually)) },
                        leadingIcon = { Icon(Icons.Default.Add, null) },
                        onClick = {
                            showAddMenu = false
                            add.open()
                        },
                    )
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.gallery_scan_barcode)) },
                        leadingIcon = { Icon(BarcodeSymbol, null) },
                        onClick = {
                            showAddMenu = false
                            onScanBarcode()
                        },
                    )
                }
            }
        }
    }

    if (showFilter) GalleryFilter(uiState, events, onClose = { showFilter = false })
    GalleryRecord(
        RecordAccount(uiState.app, uiState.glance, uiState.storage),
        add,
        imageLoader,
        onRecord = events.setRecord,
        suggest = events.suggest,
        onScan = onScanBarcode,
    )
}

/** The search field's own text, and what puts the cursor there. */
private class SearchText(val value: String, val focus: FocusRequester, val onValue: (String) -> Unit)

/** Search, filter button, scan and sort above the grid. */
@Composable
private fun GallerySearch(
    uiState: GalleryState,
    events: GalleryEvents,
    search: SearchText,
    onSearchBarcode: () -> Unit,
    onFilter: () -> Unit,
    record: Pair<String, () -> Unit>,
) {
    val gallery = uiState.gallery
    SearchWithFilter(
        value = search.value,
        onValue = {
            search.onValue(it)
            events.search(it)
        },
        placeholder = stringResource(R.string.gallery_search_placeholder),
        activeFilter = uiState.activeFilters(),
        onFilter = onFilter,
        // Scanning here searches the collection; the FAB's scan adds (or opens) a set instead.
        onScanNumber = onSearchBarcode,
        record = record,
        focus = search.focus,
        active = listOfNotNull(
            accountFilter(uiState.glance.householdMembers, uiState.accountChoice()) { events.account(ScopeFilter.ALL) },
            storageFilter(uiState.storageChoice()) { events.storageLocation("") },
            gallery.galleryTheme.takeIf { it.isNotBlank() }?.let { ActiveFilter(it) { events.theme("") } },
        ),
        sorting = {
            SortMenu(
                options = SetSort.entries.map { it to it.label() },
                chosen = gallery.gallerySort,
                onChoice = events.sorting,
                default = SetSort.DEFAULT,
            )
        },
    )
}

/** What sits below the search: skeleton, error, empty collection, no hits, or the grid. */
@Composable
private fun GalleryContent(
    display: GalleryDisplay,
    uiState: GalleryState,
    searchText: String,
    onRefresh: () -> Unit,
    onReset: () -> Unit,
    empty: @Composable () -> Unit,
    list: @Composable () -> Unit,
) {
    val gallery = uiState.gallery
    val stats = gallery.stats
    when (display) {
        GalleryDisplay.LOADING -> SkeletonRaster(
            ReadableColumns(160.dp),
            tileHeight = 252.dp,
            headerRow = true,
            imageRatio = IMAGE_ASPECT_RATIO
        )
        // Error and empty collection look different and offer
        // different things: here the reason and a retry.
        GalleryDisplay.ERROR -> GalleryHint {
            ErrorHint(
                gallery.fetch.errorMessage?.sentence(),
                onRefresh,
                gallery.fetch.errorKind,
                gallery.fetch.errorAction,
            )
        }
        GalleryDisplay.EMPTY -> empty()
        GalleryDisplay.NO_HITS -> GalleryHint {
            // The figures refer to the whole collection — even with no hits.
            if (stats != null) GalleryMetrics(stats)
            NoHitsForSearch(searchText)
            OutlinedButton(onClick = onReset, colors = secondaryButtonColors(), border = secondaryButtonBorder()) {
                Text(stringResource(R.string.search_clear_all))
            }
        }
        GalleryDisplay.LIST -> list()
    }
}

/**
 * The empty collection: a call to add the first set, by number or barcode, the same dialog as the plus button,
 * and below it the first steps as in the web app ([GalleryFirstSteps]); both go with the first set.
 */
@Composable
private fun GalleryEmpty(onAdd: () -> Unit, onScanBarcode: () -> Unit, admin: Boolean) {
    GalleryHint {
        Image(painterResource(R.drawable.ic_logo), null, Modifier.size(64.dp))
        Text(stringResource(R.string.gallery_no_sets), fontWeight = FontWeight.SemiBold)
        Text(
            stringResource(R.string.gallery_empty_hint),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center
        )
        // The same dialog as the plus button — no second entry path.
        ButtonStack {
            Button(onClick = onAdd, modifier = Modifier.fillMaxWidth()) {
                Icon(Icons.Default.Add, null, Modifier.size(withFont(18.dp)))
                Spacer(Modifier.width(Spacing.small))
                Text(stringResource(R.string.gallery_add_first))
            }
            OutlinedButton(
                onClick = onScanBarcode,
                modifier = Modifier.fillMaxWidth(),
                colors = secondaryButtonColors(),
                border = secondaryButtonBorder()
            ) {
                Icon(BarcodeSymbol, null, Modifier.size(withFont(18.dp)))
                Spacer(Modifier.width(Spacing.small))
                Text(stringResource(R.string.gallery_scan_barcode))
            }
        }
        GalleryFirstSteps(admin)
    }
}

/** Name, number, theme and price below a tile's image at normal font, with the card's padding. */
private val TILE_TEXT_HEIGHT = 150.dp

/** Figures and tiles; the set whose detail is open next to it is marked. */
@Composable
private fun GalleryRaster(
    uiState: GalleryState,
    imageLoader: ImageLoader,
    gridState: LazyGridState,
    onSetClick: (String) -> Unit,
) {
    val gallery = uiState.gallery
    val stats = gallery.stats
    val chosen = LocalOpenDetail.current
    val columns = ReadableColumns(160.dp)
    val fold = rememberTabletopFold()
    var top by remember { mutableFloatStateOf(0f) }
    // List rows as soon as only one column fits, the font is large or a tile would not fit the visible
    // height: at 130 % a tile stood across the full width and one set filled the screen, and in phone
    // landscape three square-ish tiles were taller than the window and the add button sat on the third.
    BoxWithConstraints(Modifier.onGloballyPositioned { top = it.boundsInWindow().top }) {
        val density = LocalDensity.current
        val available = maxWidth - Spacing.medium * 2
        val count = with(columns) { density.count(available, Spacing.small) }.coerceAtLeast(1)
        val tileWidth = (available - Spacing.small * (count - 1)) / count
        // In tabletop posture only the part above the fold is looked at.
        val visible = fold?.let { with(density) { (it - top).toDp() } }?.takeIf { it > 0.dp }?.coerceAtMost(maxHeight) ?: maxHeight
        val tooTall = tileWidth / IMAGE_ASPECT_RATIO + TILE_TEXT_HEIGHT > visible
        val row = largeFont() || count <= 1 || tooTall
        LazyVerticalGrid(
            columns = if (row) RowColumns else columns,
            state = gridState,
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
                item(key = "gallery-stats", span = { GridItemSpan(maxLineSpan) }, contentType = "stats") {
                    GalleryMetrics(stats)
                }
            }
            itemsIndexed(gallery.sets, key = { _, s -> s.setNumber }, contentType = { _, _ -> "set" }) { index, set ->
                Moved {
                    SetCard(
                        set, uiState.app.serverUrl, imageLoader, onSetClick, index,
                        price = uiState.prices[set.setNumber], currency = uiState.app.currency,
                        picked = set.setNumber == chosen, row = row, waiting = set.setNumber in gallery.waiting
                    )
                }
            }
        }
    }
}
