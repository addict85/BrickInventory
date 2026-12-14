package ch.brickinventoryapp.parts.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.data.SparePartChoice
import ch.brickinventoryapp.model.domain.CategoryChoice
import ch.brickinventoryapp.model.domain.ColorPicker
import ch.brickinventoryapp.model.domain.PartsMetricsView
import ch.brickinventoryapp.parts.ui.PartsFilter
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.FilterCount
import ch.brickinventoryapp.ui.components.SortMenu
import ch.brickinventoryapp.uiinventory.ui.AccountFilterSection
import ch.brickinventoryapp.uiinventory.ui.ActiveFilter
import ch.brickinventoryapp.uiinventory.ui.FilterChoice
import ch.brickinventoryapp.uiinventory.ui.FilterSection
import ch.brickinventoryapp.uiinventory.ui.FilterSheetFrame
import ch.brickinventoryapp.uiinventory.ui.GalleryStatChip
import ch.brickinventoryapp.uiinventory.ui.LocationFilterSection
import ch.brickinventoryapp.uiinventory.ui.MetricsSeries
import ch.brickinventoryapp.uiinventory.ui.ViewSection
import ch.brickinventoryapp.uiinventory.ui.accountFilter
import ch.brickinventoryapp.uiinventory.ui.partsBreakdown
import ch.brickinventoryapp.uiinventory.ui.storageFilter

/** The parts' filter sheet: account, storage location, spare parts, color and category, view. */
@Composable
internal fun PartsFilterSheet(filter: PartsFilterContext, onClose: () -> Unit) {
    val actions = filter.actions
    val partsState = filter.partsState
    val spare = partsState.filter.spare
    val color = partsState.filter.color
    val category = partsState.filter.category
    val householdMembers = filter.members
    val scopeMode = filter.account
    val storageLocations = filter.locations
    val storageMode = filter.storage
    val colorEntries = filter.colors
    val categoryEntries = filter.categories
    val onScopeChange: (String) -> Unit = filter::onAccount
    val onStorageChange: (String) -> Unit = filter::onStorage
    // Only reset what deviates: every change reloads the list.
    val reset: () -> Unit = filter::reset
    val active = FilterCount.parts(householdMembers, scopeMode, storageLocations, storageMode, spare, color, category)
    FilterSheetFrame(onClose = onClose, resetOn = reset.takeIf { active > 0 }) {
        AccountFilterSection(householdMembers, scopeMode, onScopeChange)
        LocationFilterSection(storageLocations, storageMode, onStorageChange, afterShare = true)
        // Spare parts — the same choice as parts-spare in the web app,
        // filtered on the SERVER (partsSpare in the state).
        FilterSection(stringResource(R.string.filter_section_spare)) {
            for ((value, text) in listOf(
                SparePartChoice.ALL to R.string.parts_filter_all,
                SparePartChoice.WITHOUT to R.string.parts_filter_no_spare,
                SparePartChoice.ONLY to R.string.parts_filter_spare,
            )) {
                FilterChoice(stringResource(text), spare == value) { actions.setPartsSpare(value) }
            }
        }
        if (colorEntries.isNotEmpty() || categoryEntries.isNotEmpty()) {
            FilterSection(stringResource(R.string.filter_section_color_category)) {
                PartsFilterRow(
                    colors = colorEntries,
                    categories = categoryEntries,
                    colorSelected = color.value.orEmpty(),
                    categorySelected = category.value.orEmpty(),
                    onColor = { actions.setPartsColorFilter(ColorPicker.from(it)) },
                    onCategory = { actions.setPartsCategoryFilter(CategoryChoice.from(it)) },
                )
            }
        }
        ViewSection(partsState.filter.view) { actions.setPartsView(it) }
    }
}

/** The parts' key figures — first row of the grid, it scrolls along. */
@Composable
internal fun PartsMetrics(stats: PartsMetricsView) {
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

/** The web app's sort orders (parts-ordnung), in the same shape as gallery and wishlist. */
@Composable
internal fun PartsSorting(chosen: PartsFilter.Order, onChoice: (PartsFilter.Order) -> Unit) {
    SortMenu(
        options = PartsFilter.Order.entries.map { it to stringResource(it.label()) },
        chosen = chosen,
        onChoice = onChoice,
        default = PartsFilter.Order.COLOR,
    )
}

internal fun PartsFilter.Order.label(): Int = when (this) {
    PartsFilter.Order.COLOR -> R.string.parts_order_color
    PartsFilter.Order.NAME -> R.string.parts_order_name
    PartsFilter.Order.QUANTITY -> R.string.parts_order_quantity
}

/** The parts' active filters as chips; each one can be removed individually, as in the sheet. */
@Composable
internal fun partsFilterChips(filter: PartsFilterContext): List<ActiveFilter> {
    val f = filter.partsState.filter
    val actions = filter.actions
    val spare = when (f.spare) {
        SparePartChoice.ALL -> null
        SparePartChoice.WITHOUT -> R.string.parts_filter_no_spare
        SparePartChoice.ONLY -> R.string.parts_filter_spare
    }?.let { ActiveFilter(stringResource(it)) { actions.setPartsSpare(SparePartChoice.ALL) } }
    return listOfNotNull(
        accountFilter(filter.members, filter.account) { filter.onAccount(ScopeFilter.ALL) },
        storageFilter(filter.locations, filter.storage) { filter.onStorage("") },
        spare,
        f.color.value?.let { w ->
            ActiveFilter(filter.colors.firstOrNull { it.value == w }?.text ?: w) {
                actions.setPartsColorFilter(ColorPicker.All)
            }
        },
        f.category.value?.let { w ->
            ActiveFilter(filter.categories.firstOrNull { it.value == w }?.text ?: w) {
                actions.setPartsCategoryFilter(CategoryChoice.All)
            }
        },
    )
}
