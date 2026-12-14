package ch.brickinventoryapp.collection.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.SetSort
import ch.brickinventoryapp.model.domain.WantedSort
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.FilterCount
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uiinventory.ui.AccountFilterSection
import ch.brickinventoryapp.uiinventory.ui.FilterChoice
import ch.brickinventoryapp.uiinventory.ui.FilterSection
import ch.brickinventoryapp.uiinventory.ui.FilterSheetFrame
import ch.brickinventoryapp.uiinventory.ui.GalleryStatChip
import ch.brickinventoryapp.uiinventory.ui.LocationFilterSection
import ch.brickinventoryapp.uiinventory.ui.MetricsSeries
import ch.brickinventoryapp.uiinventory.ui.partsBreakdown

/**
 * Account, storage location and theme of the gallery. Every choice applies right away on the
 * server; the sheet stays open, so several can be set. Sorting
 * has its own menu next to the filter button.
 */
@Composable
internal fun GalleryFilter(uiState: GalleryState, events: GalleryEvents, onClose: () -> Unit) {
    val members = uiState.glance.householdMembers
    val account = uiState.accountChoice()
    val onAccount = events.account
    val locations = uiState.storage.locations
    val storage = uiState.storageChoice()
    val onStorage = events.storageLocation
    val themes = uiState.gallery.galleryThemes
    val theme = uiState.gallery.galleryTheme
    val onTheme = events.theme
    // Only reset what differs: every change reloads the list.
    val reset: () -> Unit = {
        if (FilterCount.account(members, account) > 0) onAccount(ScopeFilter.ALL)
        if (FilterCount.storage(locations, storage) > 0) onStorage("")
        if (theme.isNotBlank()) onTheme("")
    }
    val active = FilterCount.gallery(members, account, locations, storage, theme)
    FilterSheetFrame(onClose = onClose, resetOn = reset.takeIf { active > 0 }) {
        AccountFilterSection(members, account, onAccount)
        LocationFilterSection(locations, storage, onStorage)
        if (themes.isNotEmpty()) {
            FilterSection(stringResource(R.string.catalog_filter_theme)) {
                FilterChoice(stringResource(R.string.catalog_all_themes), theme.isEmpty()) { if (theme.isNotEmpty()) onTheme("") }
                themes.forEach { t -> FilterChoice(t, theme == t) { onTheme(if (theme == t) "" else t) } }
            }
        }
    }
}

/** The gallery's account scope and chosen storage location. */
internal fun GalleryState.accountChoice(): String =
    glance.scopeModes[ScopeFilter.View.GALLERY] ?: ScopeFilter.ALL

internal fun GalleryState.storageChoice(): String =
    storage.modes[ScopeFilter.View.GALLERY] ?: ""

/** The collection's figures — the grid's first row, it scrolls with it. */
@Composable
internal fun GalleryMetrics(stats: MetricsView) {
    MetricsSeries(collapsible = true) {
        GalleryStatChip(stats.totalSets, R.plurals.gallery_stat_sets)
        GalleryStatChip(stats.totalQuantity, R.plurals.gallery_stat_units)
        GalleryStatChip(
            stats.totalParts,
            R.plurals.gallery_stat_parts,
            partsBreakdown(stats.partsFromSets, stats.partsSingle)
        )
        // Always all figures, even at 0: a row whose chips come and go depending on the
        // inventory doesn't read consistently; 0 figures is information too.
        GalleryStatChip(stats.totalMinifigs, R.plurals.gallery_stat_minifigs)
        GalleryStatChip(stats.totalInstructions, R.plurals.gallery_stat_instructions)
    }
}

/**
 * Centered, scrollable and with a margin: the content must be fully
 * reachable in landscape too, and PullToRefreshBox needs a scrollable child so
 * pulling to refresh keeps working.
 */
@Composable
internal fun GalleryHint(content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.huge),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.small, Alignment.CenterVertically),
        content = content,
    )
}

/** Label of a sort order; spelled out so a new value here stands out. */
@Composable
internal fun SetSort.label(): String = stringResource(
    when (this) {
        SetSort.NEWEST -> R.string.gallery_sort_added_desc
        SetSort.OLDEST -> R.string.gallery_sort_added_asc
        SetSort.NAME -> R.string.gallery_sort_name
        SetSort.NUMBER -> R.string.gallery_sort_number
        SetSort.YEAR -> R.string.gallery_sort_year_desc
        SetSort.PRICE_DESCENDING -> R.string.gallery_sort_price_desc
        SetSort.PRICE_ASCENDING -> R.string.gallery_sort_price_asc
        SetSort.QUANTITY_DESCENDING -> R.string.gallery_sort_qty_desc
        SetSort.QUANTITY_ASCENDING -> R.string.gallery_sort_qty_asc
    }
)

/** The same labels for the watchlist; without a quantity there. */
@Composable
internal fun WantedSort.label(): String = stringResource(
    when (this) {
        WantedSort.NEWEST -> R.string.gallery_sort_added_desc
        WantedSort.OLDEST -> R.string.gallery_sort_added_asc
        WantedSort.NAME -> R.string.gallery_sort_name
        WantedSort.NUMBER -> R.string.gallery_sort_number
        WantedSort.YEAR -> R.string.gallery_sort_year_desc
        WantedSort.PRICE_DESCENDING -> R.string.gallery_sort_price_desc
        WantedSort.PRICE_ASCENDING -> R.string.gallery_sort_price_asc
    }
)
