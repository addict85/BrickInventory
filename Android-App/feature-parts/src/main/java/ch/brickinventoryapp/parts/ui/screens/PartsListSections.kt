package ch.brickinventoryapp.parts.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.parts.ui.ColorGroup
import ch.brickinventoryapp.parts.ui.PartListUiState
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.BoxRow
import ch.brickinventoryapp.ui.components.ThrottledAnnouncement
import ch.brickinventoryapp.ui.components.announce
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uistate.running
import coil3.ImageLoader

/**
 * Own stock in a row of its own: the row above puts the list together, the stock enters numbers
 * into the finished list. "nur lose Teile" stands next to the button, because the choice changes
 * from question to question.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun StockSection(
    uiState: PartListUiState,
    hasSubAccounts: Boolean,
    onLoadStock: () -> Unit,
    onLooseOnly: (Boolean) -> Unit,
    onWithSubAccounts: (Boolean) -> Unit,
    /** The list's other secondary action, in the same row: a row each pushed the list off a small screen. */
    beside: @Composable () -> Unit,
) {
    val looseOnly = uiState.looseOnly
    val withSubAccounts = uiState.withSubAccounts
    // Runs in the ViewModel: a rotation does not abort the comparison.
    val stockRunning = uiState.stock.running
    // Stacked: the choice's label is long and does not fit next to the button
    // on a 360-dp phone.
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.tiny)) {
        // Outlined: a second filled button fought with "Bauliste erstellen"
        // over being the main action.
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.small), verticalArrangement = Arrangement.spacedBy(Spacing.tiny)) {
            StockButton(stockRunning, onLoadStock)
            beside()
        }
        BoxRow(stringResource(R.string.partslist_only_loose), looseOnly, onLooseOnly)
        // Second choice, a different question: the first says WHICH KIND of
        // parts counts, this one says WHOSE. Both act
        // together — "nur manuell erfasste" plus "mit
        // Unterkonten" counts the manually entered parts of the
        // whole household.
        if (hasSubAccounts) {
            BoxRow(stringResource(R.string.partslist_include_subs), withSubAccounts, onWithSubAccounts)
        }
    }
}

@Composable
private fun StockButton(running: Boolean, onClick: () -> Unit) {
    OutlinedButton(onClick, enabled = !running, colors = secondaryButtonColors(), border = secondaryButtonBorder(!running)) {
        // Only the icon turns into a spinner of the same size, the label stays: otherwise
        // the button would shrink and the row would jump.
        if (running) {
            CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
        } else {
            Icon(Icons.Default.Inventory2, null, Modifier.size(withFont(16.dp)))
        }
        Spacer(Modifier.width(Spacing.tiny))
        Text(stringResource(R.string.partslist_fill_owned))
    }
}

/** The last status sentence and, while the PDF is being created, its live countdown. */
@Composable
internal fun PartsListStatus(status: String, pdfStatus: String?) {
    if (status.isNotBlank()) {
        Text(
            status,
            Modifier.announce(),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }

    // Live countdown while the PDF is being created (only while an export is running).
    pdfStatus?.let { txt ->
        // Visible every second, announced every ten.
        ThrottledAnnouncement(txt)
        Text(
            txt,
            Modifier.clearAndSetSemantics { contentDescription = txt },
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.primary
        )
    }
}

/** The finished list, grouped by color, below what explains it ([head]). The ViewModel groups and sorts. */
@Composable
internal fun BuildList(
    groups: List<ColorGroup>,
    listState: LazyListState = rememberLazyListState(),
    serverUrl: String,
    imageLoader: ImageLoader,
    onPresent: ((PartialKey, Int) -> Unit)? = null,
    head: (@Composable () -> Unit)? = null,
) {
    LazyColumn(
        state = listState,
        contentPadding = PaddingValues(Spacing.medium),
        verticalArrangement = Arrangement.spacedBy(Spacing.large)
    ) {
        if (head != null) item(key = "legende") { head() }
        groups.forEachIndexed { groupIdx, (colorName, colorParts) ->
            // Content types: a color header every few rows would otherwise take over a row's slot and its
            // composition, and the next row would be built from scratch.
            item(key = "header_${groupIdx}_$colorName", contentType = "header") {
                ColorGroupsHeader(colorName, colorParts)
            }
            items(
                colorParts,
                key = { "${groupIdx}_${it.partNumber}_${it.colorId}_${it.colorName}" },
                contentType = { "row" },
            ) { part ->
                PartListRow(part, serverUrl, imageLoader, onPresent)
            }
        }
    }
}
