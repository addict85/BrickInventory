package ch.brickinventoryapp.uiinventory.parts

import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.MinifigsMetricsView
import ch.brickinventoryapp.model.domain.PartsMetricsView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.uiinventory.ui.GalleryStatChip
import ch.brickinventoryapp.uiinventory.ui.MetricsSeries
import ch.brickinventoryapp.uiinventory.ui.partsBreakdown

/** The parts' key figures — first row of the grid, it scrolls along. */
@Composable
public fun PartsMetrics(stats: PartsMetricsView) {
    MetricsSeries(collapsible = true) {
        GalleryStatChip(stats.uniqueParts, R.plurals.parts_stat_types)
        GalleryStatChip(stats.uniqueColors, R.plurals.parts_stat_colors)
        GalleryStatChip(
            stats.partsTotal,
            R.plurals.parts_stat_total,
            partsBreakdown(stats.partsFromSets, stats.partsSingle)
        )
    }
}

/** The minifigures' key figures — first row of the grid, it scrolls along. */
@Composable
public fun MinifigsMetrics(minifigStats: MinifigsMetricsView) {
    MetricsSeries(collapsible = true) {
        // Numbers from the server (getMinifigStats): computed from the list, the
        // manually entered figures, which are filtered out here, would be missing.
        GalleryStatChip(minifigStats.types, R.plurals.minifigs_stat_types)
        GalleryStatChip(minifigStats.totalQuantity, R.plurals.minifigs_stat_total)
        GalleryStatChip(minifigStats.manual, R.plurals.minifigs_stat_manual)
    }
}

/** The narrowest tile of the parts grid; owner and a share's guest lay it out alike. */
public val PART_COLUMN: Dp = 120.dp

/** The narrowest tile of the minifigures grid: a figure's name needs more width than a part's. */
public val MINIFIG_COLUMN: Dp = 140.dp
