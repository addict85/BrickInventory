package ch.brickinventoryapp.uiinventory.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.SetSort
import ch.brickinventoryapp.model.domain.WantedSort
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uiinventory.ui.GalleryStatChip
import ch.brickinventoryapp.uiinventory.ui.MetricsSeries
import ch.brickinventoryapp.uiinventory.ui.partsBreakdown

/** The collection's figures — the grid's first row, it scrolls with it. */
@Composable
public fun GalleryMetrics(stats: MetricsView) {
    MetricsSeries(collapsible = true) {
        GalleryStatChip(stats.totalSets, R.plurals.gallery_stat_sets)
        GalleryStatChip(stats.totalQuantity, R.plurals.gallery_stat_units)
        GalleryStatChip(
            stats.totalParts,
            R.plurals.gallery_stat_parts,
            partsBreakdown(stats.partsFromSets, stats.partsSingle)
        )
        // Figures even at 0: they are part of every collection. „0 Anleitungen“ leads nowhere,
        // so that chip appears with the first instruction, as in the web app (docs/ui-glossary.md).
        GalleryStatChip(stats.totalMinifigs, R.plurals.gallery_stat_minifigs)
        if (stats.totalInstructions > 0) GalleryStatChip(stats.totalInstructions, R.plurals.gallery_stat_instructions)
    }
}

/**
 * Centered, scrollable and with a margin: the content must be fully
 * reachable in landscape too, and PullToRefreshBox needs a scrollable child so
 * pulling to refresh keeps working.
 */
@Composable
public fun GalleryHint(content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.huge),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.small, Alignment.CenterVertically),
        content = content,
    )
}

/** Label of a sort order; spelled out so a new value here stands out. */
@Composable
public fun SetSort.label(): String = stringResource(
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
public fun WantedSort.label(): String = stringResource(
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
