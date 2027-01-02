package ch.brickinventoryapp.uiinventory.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.FilterAlt
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.InputChip
import androidx.compose.material3.InputChipDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedIconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.accountOptions
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.ScanButton
import ch.brickinventoryapp.ui.components.SearchField
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.components.largeFont
import ch.brickinventoryapp.ui.components.searchFieldWidth
import ch.brickinventoryapp.ui.theme.Spacing

/**
 * Search, and next to it a „Filter“ button — the header above gallery, parts and minifigs. The filters live
 * in the sheet, so five rows of them do not push the grid down on the phone; the number on the button says
 * whether and how many of them currently apply.
 */
@Composable
public fun SearchWithFilter(
    value: String,
    onValue: (String) -> Unit,
    placeholder: String,
    activeFilter: Int,
    onFilter: () -> Unit,
    /** Scanning as an icon next to the filter; null = no scanner on this screen. */
    onScanNumber: (() -> Unit)? = null,
    /** The sort menu (SortMenu) between filter and scan; null = no sorting. */
    sorting: (@Composable () -> Unit)? = null,
    /**
     * Capture with its description; it only sits here with large text, otherwise
     * it floats as an AddFab. Null = this screen captures nothing.
     */
    record: Pair<String, () -> Unit>? = null,
    /** The active filters; they sit as chips under the search field and can be removed individually. */
    active: List<ActiveFilter> = emptyList(),
    /** Puts the cursor into the search field from outside; null = only a tap does. */
    focus: FocusRequester? = null,
) {
    Column(Modifier.fillMaxWidth()) {
        SearchAndButtons(value, onValue, placeholder, focus, HeaderButtons(activeFilter, onFilter, onScanNumber, sorting, record))
        ActiveFilterSeries(active)
    }
}

/** The buttons next to the search field, as [SearchWithFilter] takes them. */
private class HeaderButtons(
    val activeFilter: Int,
    val onFilter: () -> Unit,
    val onScanNumber: (() -> Unit)?,
    val sorting: (@Composable () -> Unit)?,
    val record: Pair<String, () -> Unit>?,
)

@Composable
private fun SearchAndButtons(
    value: String,
    onValue: (String) -> Unit,
    placeholder: String,
    focus: FocusRequester?,
    header: HeaderButtons
) {
    val focusable = focus?.let { Modifier.focusRequester(it) } ?: Modifier
    val onScanNumber = header.onScanNumber
    val sorting = header.sorting
    // As wide as the grid below it (ReadingWidth.kt): if the bar ended at 840 dp,
    // it stood on the tablet right in the middle over the tiles.
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        // Filter, sort and scan all the same: three icons with a tooltip and a name for
        // TalkBack. On the tablet, „Filter“ was labeled next to two bare icons.
        // The number on the icon also says how many filters are active.
        val large = largeFont()
        // With large text, capture sits in this row instead of floating: over a
        // list that shows only two entries, the floating button covered its text.
        val addHere = header.record.takeIf { large }
        val buttons: @Composable () -> Unit = { HeaderButtonRow(header, addHere) }
        // With large text, the buttons go below the field: next to it, only „Suche…"
        // was left of the placeholder. A filter button alone stays next to it; on its own row
        // it stood lost above the grid (parts, figures).
        // A wide row (landscape, tablet) has room for the placeholder beside the buttons; stacked there, they
        // took a second row of a low window.
        val stacked = large && maxWidth < ONE_ROW_WIDTH && (onScanNumber != null || sorting != null || addHere != null)
        if (stacked) {
            Column {
                SearchField(value = value, onValue = onValue, placeholder = placeholder, modifier = focusable.fillMaxWidth())
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End,
                    verticalAlignment = Alignment.CenterVertically
                ) { buttons() }
            }
        } else {
            // The field flush with the grid's left edge, the buttons with its right edge: right after a
            // capped field they floated in the middle of a wide window and lined up with nothing.
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                SearchField(
                    value = value,
                    onValue = onValue,
                    placeholder = placeholder,
                    modifier = focusable.then(Modifier.searchFieldWidth(this))
                )
                Row(verticalAlignment = Alignment.CenterVertically) { buttons() }
            }
        }
    }
}

/** Filter, sort, scan and (large text only) capture; the last one present ends flush with the grid's edge. */
@Composable
private fun HeaderButtonRow(header: HeaderButtons, addHere: Pair<String, () -> Unit>?) {
    val onScanNumber = header.onScanNumber
    val sorting = header.sorting
    val follows = onScanNumber != null || sorting != null || addHere != null
    FilterButton(header.activeFilter, header.onFilter, Modifier.padding(end = if (follows) Spacing.tiny else 14.dp))
    if (sorting != null) Box(Modifier.padding(end = if (onScanNumber != null || addHere != null) Spacing.tiny else 14.dp)) { sorting() }
    if (onScanNumber != null) {
        ScanButton(
            onScanNumber,
            Modifier.padding(end = if (addHere != null) Spacing.tiny else 14.dp)
        )
    }
    if (addHere != null) {
        WithTooltip(addHere.first, Modifier.padding(end = 14.dp)) {
            FilledIconButton(onClick = addHere.second) { Icon(Icons.Default.Add, contentDescription = addHere.first) }
        }
    }
}

/** From this width search field and buttons share one row at large font too. */
private val ONE_ROW_WIDTH = 600.dp

/** An active filter: what it shows and how it's removed. */
public data class ActiveFilter(val text: String, val remove: () -> Unit)

/**
 * The active filters under the search field, each a chip with an X. The number on the filter button
 * only said „2“; which two, you only saw inside the sheet, and removing meant going in.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ActiveFilterSeries(filter: List<ActiveFilter>) {
    if (filter.isEmpty()) return
    FlowRow(
        Modifier.fillMaxWidth().padding(horizontal = Spacing.large).padding(bottom = Spacing.tiny),
        horizontalArrangement = Arrangement.spacedBy(Spacing.small),
        verticalArrangement = Arrangement.spacedBy(Spacing.tiny),
    ) {
        for (f in filter) {
            val name = stringResource(R.string.filter_remove, f.text)
            InputChip(
                selected = false,
                onClick = f.remove,
                label = { Text(f.text, maxLines = 2) },
                trailingIcon = { Icon(Icons.Default.Close, null, Modifier.size(InputChipDefaults.IconSize)) },
                modifier = Modifier.semantics { contentDescription = name },
            )
        }
    }
}

/** The account filter as a chip, when active; the name as in the sheet. */
@Composable
public fun accountFilter(members: List<MemberView>, value: String, onRemove: () -> Unit): ActiveFilter? {
    if (value == ScopeFilter.ALL) return null
    val text = accountOptions(
        members,
        labelAll = stringResource(R.string.household_scope_all),
        labelOwn = stringResource(R.string.household_scope_own),
    ).firstOrNull { it.first == value }?.second ?: return null
    return ActiveFilter(text, onRemove)
}

/** The storage-location filter as a chip, when active. */
public fun storageFilter(value: String, onRemove: () -> Unit): ActiveFilter? =
    value.takeIf { it.isNotBlank() }?.let { ActiveFilter(it, onRemove) }

@Composable
private fun FilterButton(active: Int, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val activeText = if (active > 0) pluralStringResource(R.plurals.filter_active, active, active) else ""
    // outline instead of the default outlineVariant (1.1–1.2:1): the border is the button's boundary.
    val edge = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
    BadgedBox(
        badge = { if (active > 0) Badge { Text(active.toString()) } },
        modifier = modifier,
    ) {
        WithTooltip(stringResource(R.string.filter_button)) {
            OutlinedIconButton(
                onClick = onClick,
                modifier = Modifier.semantics { if (active > 0) stateDescription = activeText },
                border = edge,
            ) {
                Icon(Icons.Default.FilterAlt, stringResource(R.string.filter_button))
            }
        }
    }
}
