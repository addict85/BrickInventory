package ch.brickinventoryapp.uiinventory.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.domain.LocationView
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.accountOptions
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.ChoiceChip
import ch.brickinventoryapp.ui.components.ViewToggle
import ch.brickinventoryapp.ui.components.largeFont
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uistate.ListView

/**
 * The sheet itself: title, „Reset“ and the sections below it. It
 * scrolls, because themes and colors can run long.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun FilterSheetFrame(
    onClose: () -> Unit,
    resetOn: (() -> Unit)?,
    content: @Composable ColumnScope.() -> Unit,
) {
    // Fully open right away: half-open, with large text, showed only the title and the first section,
    // and whoever looked for „Reset" had to drag it open first.
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = rememberBottomSheetState(
            initialValue = SheetValue.Hidden,
            enabledValues = setOf(SheetValue.Hidden, SheetValue.Expanded)
        )
    ) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
                .padding(horizontal = Spacing.large).padding(bottom = Spacing.veryLarge),
            verticalArrangement = Arrangement.spacedBy(Spacing.large),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    stringResource(R.string.filter_title),
                    Modifier.weight(1f).semantics { heading() },
                    fontWeight = FontWeight.Bold,
                    style = MaterialTheme.typography.titleMedium
                )
                if (resetOn != null) {
                    TextButton(onClick = resetOn) { Text(stringResource(R.string.filter_reset)) }
                }
            }
            content()
        }
    }
}

/**
 * A section of the sheet: heading and a wrapping row of chips. Each section
 * is a single choice; TalkBack jumps from section to section by heading.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
public fun FilterSection(title: String, chips: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
        FlowRow(
            Modifier.selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(Spacing.small),
            verticalArrangement = Arrangement.spacedBy(Spacing.tiny),
        ) { chips() }
    }
}

/**
 * A chip of the sheet, read out as a radio button. Long names wrap instead of
 * being truncated; only with normal text size is the chip width-constrained.
 */
@Composable
public fun FilterChoice(text: String, chosen: Boolean, onClick: () -> Unit) {
    ChoiceChip(text, chosen, onClick, if (largeFont()) Modifier else Modifier.widthIn(max = 220.dp))
}

/** Account filter as a section — only when there is something to choose in the household. */
@Composable
public fun AccountFilterSection(members: List<MemberView>, current: String, onSelect: (String) -> Unit) {
    val options = accountOptions(
        members,
        labelAll = stringResource(R.string.household_scope_all),
        labelOwn = stringResource(R.string.household_scope_own),
    )
    if (options.isEmpty()) return
    val value = ScopeFilter.sanitize(current, options)
    FilterSection(stringResource(R.string.household_scope_label)) {
        options.forEach { (v, text) -> FilterChoice(text, v == value) { if (v != value) onSelect(v) } }
    }
}

/**
 * Storage-location filter as a section — only when a location is captured anywhere, or one is still chosen: a chosen
 * location that has since been emptied keeps filtering, so it stays visible here and can be taken back. The number counts
 * what the filter filters ([afterShare]), with a unit: „Keller (42)“ for three sets read
 * like an error.
 */
@Composable
public fun LocationFilterSection(
    locations: List<LocationView>,
    current: String,
    onSelect: (String) -> Unit,
    afterShare: Boolean = false
) {
    if (locations.isEmpty() && current.isBlank()) return
    FilterSection(stringResource(R.string.detail_storage)) {
        FilterChoice(stringResource(R.string.filter_storage_all), current.isBlank()) { if (current.isNotBlank()) onSelect("") }
        if (current.isNotBlank() && locations.none { it.location == current }) FilterChoice(current, true) {}
        locations.forEach { o ->
            val number = if (afterShare) o.parts else o.sets
            val text = pluralStringResource(
                if (afterShare) R.plurals.filter_storage_location_parts else R.plurals.filter_storage_location_sets,
                number,
                o.location,
                number
            )
            FilterChoice(text, o.location == current) { if (o.location != current) onSelect(o.location) }
        }
    }
}

/** Cards or table — not a filter choice, but the same spot as the filters. */
@Composable
public fun ViewSection(current: ListView, onSwitch: (ListView) -> Unit) {
    FilterSection(stringResource(R.string.filter_section_view)) { ViewToggle(current, onSwitch) }
}
