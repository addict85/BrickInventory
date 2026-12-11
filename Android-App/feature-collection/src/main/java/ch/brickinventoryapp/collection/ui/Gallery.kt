package ch.brickinventoryapp.collection.ui

import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.SetSort
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.state.ui.viewmodel.Revalidated
import ch.brickinventoryapp.ui.LoadingIndicator
import ch.brickinventoryapp.ui.loadingIndicator
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.loading
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.scan

/** The gallery's filters as typed; the list follows the search only after the pause. */
internal data class GalleryFilters(val search: String = "", val theme: String = "", val sort: SetSort = SetSort.DEFAULT)

/**
 * The gallery's state from its inputs, in ONE place and without a ViewModel: the filters as
 * typed, the source's rows with how their refresh went, and the key figures. A source never
 * loaded shows no tiles; the theme filter keeps the themes of the unfiltered list.
 */
internal fun galleryState(
    filters: Flow<GalleryFilters>,
    listing: Flow<Revalidated<SetView>>,
    stats: Flow<MetricsView?>,
): Flow<GalleryUiState> = combine(filters, listing, stats) { f, l, s ->
    val sets = if (l.local.state != null) l.local.list else emptyList()
    GalleryUiState(
        sets = sets, galleryQuery = f.search, galleryTheme = f.theme, gallerySort = f.sort,
        galleryThemes = if (f.search.isBlank() && f.theme.isBlank() && l.local.state != null) themesFrom(sets) else emptyList(),
        galleryTotal = sets.size, fetch = if (l.fetch is Load.Data) Load.Data(Unit) else l.fetch,
        offlineStatus = l.offlineState, stats = s
    )
}.scan(GalleryUiState()) { before, now ->
    // The server sends the themes only with the unfiltered list; a filter keeps the last ones.
    if (now.galleryThemes.isEmpty() && (now.galleryQuery.isNotBlank() || now.galleryTheme.isNotBlank())) {
        now.copy(galleryThemes = before.galleryThemes)
    } else {
        now
    }
}.drop(1)

/** The themes of the cached sets for the filter; the server otherwise only sends them with page 1. */
private fun themesFrom(sets: List<SetView>): List<String> =
    sets.mapNotNull { it.theme?.takeIf(String::isNotBlank) }.distinct().sorted()

/** What the gallery shows when no tile exists yet — or else the list. */
internal typealias GalleryDisplay = LoadingIndicator

/**
 * A load error and an empty collection call for different things: one
 * "Try again", the other "Add set". Loaded sets take priority —
 * a failed reload leaves the old list standing.
 */
internal fun galleryDisplay(g: GalleryUiState, filtered: Boolean): GalleryDisplay =
    loadingIndicator(g.sets.isNotEmpty(), g.fetch.loading, g.fetch is Load.Failure, filtered)
