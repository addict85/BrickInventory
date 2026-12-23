package ch.brickinventoryapp.uiinventory.finances

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.ValuationSetView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.WITHOUT_COLOR
import ch.brickinventoryapp.model.util.resolveThumbUrl
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.LabelAndValue
import ch.brickinventoryapp.ui.components.SectionTitle
import ch.brickinventoryapp.ui.components.SelectionChip
import ch.brickinventoryapp.ui.components.quantity
import ch.brickinventoryapp.ui.components.readAloudAs
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uiinventory.ui.ConditionBadges
import ch.brickinventoryapp.uiinventory.ui.FinanceImage
import ch.brickinventoryapp.uiinventory.ui.PnlBadge
import ch.brickinventoryapp.uiinventory.ui.quantityManual
import coil3.ImageLoader

// The sections of the finances page: portfolio chart, key-figure cards,
// category filter and the three lists. As with SetDetailSections.kt, extensions
// on `LazyListScope` instead of @Composable functions, because they enter items into the list.

/** Grand total under the rows: the sections' values and the total from the server's overview. */
public fun LazyListScope.financeGrandTotal(overview: FinanceOverviewView, fmtValue: (Money?) -> String) {
    item(key = "grand-total") {
        val s = overview.sections
        Spacer(Modifier.height(Spacing.tiny))
        Card(
            modifier = Modifier.fillMaxWidth(),
            shape = Shapes.bar,
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            elevation = CardDefaults.cardElevation(defaultElevation = Shapes.cardElevation)
        ) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                val small = MaterialTheme.typography.bodySmall
                LabelAndValue(
                    stringResource(R.string.finance_total_sets),
                    fmtValue(s.sets.value),
                    style = small,
                    valueWeight = FontWeight.Normal
                )
                LabelAndValue(
                    stringResource(R.string.finance_total_manual_parts),
                    fmtValue(s.parts.value),
                    style = small,
                    valueWeight = FontWeight.Normal
                )
                LabelAndValue(
                    stringResource(R.string.finance_total_manual_minifigs),
                    fmtValue(s.figs.value),
                    style = small,
                    valueWeight = FontWeight.Normal
                )
                HorizontalDivider()
                LabelAndValue(
                    stringResource(R.string.finance_grand_total),
                    fmtValue(overview.cards.totalMarketValue),
                    style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold),
                    labelColor = MaterialTheme.colorScheme.onSurface,
                    valueWeight = FontWeight.Bold
                )
                // As with the footnote on the web: without the note, the total read as the value of all positions.
                val withoutMarket = overview.positions.withoutMarketPrice
                if (withoutMarket > 0) {
                    Text(
                        pluralStringResource(R.plurals.finance_total_without_market, withoutMarket, withoutMarket),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

/** Manually entered minifigures, listed one by one. */
public fun LazyListScope.financeFigRows(
    figsValuation: FiguresValuationView?,
    showFigs: Boolean,
    serverUrl: String,
    imageLoader: ImageLoader,
    fmtValue: (Money?) -> String,
    onManualClick: (type: ItemKind, id: String, colorId: Int, name: String?) -> Unit
) {
    // ── Manually entered minifigures — list individually, like the sets ─
    val figsItems = figsValuation?.figs ?: emptyList()
    if (figsItems.isNotEmpty() && showFigs) {
        item(key = "figs-title") {
            SectionTitle(
                stringResource(R.string.finance_section_minifigs),
                Modifier.padding(top = Spacing.small, bottom = Spacing.hairline, start = Spacing.tiny)
            )
        }
        items(minifigRows(figsItems), key = { it.second.key }) { (fig, row) ->
            // Image via image_local and the server proxy, not raw via fig.imageUrl — otherwise
            // it would be missing offline and for sources only the server can reach.
            val figImg = remember(fig.imageLocal, fig.imageUrl, serverUrl) {
                resolveThumbUrl(serverUrl, fig.imageLocal, fig.imageUrl)
            }
            ManualFinanceRow(
                imageUrl = figImg,
                imageLoader = imageLoader,
                onClick = { onManualClick(ItemKind.FIG, fig.figNumber, WITHOUT_COLOR, fig.figName) },
                title = fig.figName ?: fig.figNumber,
                blId = fig.blFigNumber ?: fig.figNumber,
                quantity = row.quantity,
                priceStr = fmtValue(row.value),
                purchaseStr = row.purchaseTotal?.let { fmtValue(it) },
                purchaseEach = row.purchasePrice.takeIf { row.quantity > 1 }?.let { fmtValue(it) },
                condition = row.condition,
                pnlPercent = row.pnlPercent,
            )
        }
        item(key = "figs-total") {
            // Also the server's count — see the reasoning for the parts.
            SubtotalRow(
                stringResource(R.string.finance_subtotal_minifigs),
                fmtValue(figsValuation?.valueTotal)
            )
        }
    }
}

/** Manually entered parts, listed one by one. */
public fun LazyListScope.financePartRows(
    partsValuation: PartsValuationView?,
    showParts: Boolean,
    serverUrl: String,
    imageLoader: ImageLoader,
    fmtValue: (Money?) -> String,
    onManualClick: (type: ItemKind, id: String, colorId: Int, name: String?) -> Unit
) {
    // ── Manually entered parts — list individually, like the sets ─────
    val partsItems = partsValuation?.parts ?: emptyList()
    if (partsItems.isNotEmpty() && showParts) {
        item(key = "parts-title") {
            SectionTitle(
                stringResource(R.string.finance_section_parts),
                Modifier.padding(top = Spacing.small, bottom = Spacing.hairline, start = Spacing.tiny)
            )
        }
        // As with the sets: one complete row per purchase price. A
        // part that was bought once new and once used
        // appears twice — each row with the market price of its own
        // condition. Without entries it stays at the one row.
        items(partRows(partsItems), key = { it.second.key }) { (part, row) ->
            val partImg = remember(part.imageLocal, part.imageUrl, serverUrl) {
                resolveThumbUrl(serverUrl, part.imageLocal, part.imageUrl)
            }
            ManualFinanceRow(
                imageUrl = partImg,
                imageLoader = imageLoader,
                onClick = { onManualClick(ItemKind.PART, part.partNumber, part.colorId, part.partName) },
                title = part.partName ?: part.partNumber,
                blId = part.blPartNumber ?: part.partNumber,
                quantity = row.quantity,
                priceStr = fmtValue(row.value),
                purchaseStr = row.purchaseTotal?.let { fmtValue(it) },
                purchaseEach = row.purchasePrice.takeIf { row.quantity > 1 }?.let { fmtValue(it) },
                condition = row.condition,
                pnlPercent = row.pnlPercent,
            )
        }
        item(key = "parts-total") {
            // The total comes from the server (value_total), not from the rows: the server sums the
            // unrounded row values and rounds once. The app's own sum of rounded rows would drift
            // against the header tile over many positions.
            SubtotalRow(
                stringResource(R.string.finance_subtotal_parts),
                fmtValue(partsValuation?.valueTotal)
            )
        }
    }
}

/** Name, number, quantity and condition of a finances set row. */
@Composable
private fun RowScope.FinanceSetDetails(set: ValuationSetView, row: FinanceRow) {
    val rowQty = row.quantity
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
        Text(
            set.name ?: set.setNumber,
            fontWeight = FontWeight.SemiBold,
            maxLines = 2,
            style = MaterialTheme.typography.bodyMedium
        )
        Text(
            set.setNumber,
            fontFamily = FontFamily.Monospace,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        if (rowQty > 1) {
            Text(
                quantityManual(rowQty),
                Modifier.readAloudAs(quantity(rowQty)),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        // State of this entry — with several cards
        // of the same set, the only distinguishing feature.
        row.condition?.let {
            Box(Modifier.padding(top = Spacing.hairline)) {
                ConditionBadges(listOf(it))
            }
        }
    }
}

/** One complete card PER PURCHASE PRICE — see the reasoning in the body. */
public fun LazyListScope.financeSetRows(
    valuation: ValuationView,
    showSets: Boolean,
    serverUrl: String,
    imageLoader: ImageLoader,
    fmtValue: (Money?) -> String,
    onSetClick: (String) -> Unit
) {
    // Section header
    if (showSets) {
        item(key = "sets-title") {
            SectionTitle(
                stringResource(R.string.finance_section_sets),
                Modifier.padding(top = Spacing.tiny, bottom = Spacing.hairline, start = Spacing.tiny)
            )
        }

        // A set with one purchase price for „Neu“ and one for „Gebraucht“ appears twice, each
        // card with the market price of its own condition — otherwise the newly bought copy would be
        // valued at the used price.
        items(setRows(valuation.sets), key = { it.second.key }) { (set, row) ->
            val priceStr    = fmtValue(row.value)
            val rowQty      = row.quantity
            val rowPurchase = row.purchaseTotal
            val rowPnl      = row.pnlPercent
            val imageUrl = resolveThumbUrl(serverUrl, set.imageLocal, set.imageUrl)
            Card(
                onClick = { onSetClick(set.setNumber) },
                modifier = Modifier.fillMaxWidth(),
                shape = Shapes.bar,
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                elevation = CardDefaults.cardElevation(defaultElevation = Shapes.cardElevation)
            ) {
                Row(Modifier.padding(Spacing.medium), verticalAlignment = Alignment.CenterVertically) {
                    FinanceImage(imageUrl, imageLoader, set.name)
                    Spacer(Modifier.width(Spacing.medium))
                    FinanceSetDetails(set, row)
                    Spacer(Modifier.width(Spacing.small))
                    // Purchase price and market price stacked, as in the web app. With several
                    // entries nothing stands here: the numbers then stand per purchase price below,
                    // a sum next to it would be a second rendering of the same values. Capped: a long purchase label
                    // in another language otherwise squeezed name and number to nothing.
                    Column(Modifier.widthIn(max = PRICE_COLUMN_MAX), horizontalAlignment = Alignment.End) {
                        // Without a market price, a word instead of a dash: the dash looked like a value.
                        // A failed fetch is not the same as "none known" (the gallery's wording), as in
                        // the web app.
                        when {
                            set.error != null ->
                                Text(
                                    stringResource(R.string.finance_price_failed),
                                    color = MaterialTheme.colorScheme.error,
                                    style = MaterialTheme.typography.bodySmall
                                )
                            set.noPrice || row.value == null ->
                                Text(
                                    stringResource(R.string.gallery_card_no_market),
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    style = MaterialTheme.typography.bodySmall
                                )
                            else -> Text(
                                priceStr,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onSurface,
                                style = MaterialTheme.typography.bodyMedium,
                                maxLines = 1,
                                softWrap = false
                            )
                        }
                        rowPurchase?.let {
                            Text(
                                purchaseLabel(fmtValue(it), row.purchasePrice.takeIf { rowQty > 1 }?.let(fmtValue)),
                                style = MaterialTheme.typography.bodySmall,
                                textAlign = TextAlign.End,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        // Trend against the purchase price of THIS entry —
                        // from the server, nothing is recalculated here.
                        rowPnl?.let {
                            Box(Modifier.padding(top = Spacing.hairline)) { PnlBadge(it) }
                        }
                    }
                }
            }
        }
    } // showSets
}

/**
 * The tab's filter bar — additive. „Alle“ is not a fourth state, but the empty selection: selected when
 * nothing is restricted; a click clears the selection. The remaining three toggle their row kind
 * individually. The set lives in FinanceUiState; why, is stated there.
 */
public fun LazyListScope.financeCategoryFilter(
    active: Set<String>,
    toggleOn: (String) -> Unit,
    onAll: () -> Unit,
) {
    item(key = "positions-title") {
        // Labelled and directly above the rows: under the chart it was unclear whether the
        // chips also filtered the curve. They only select the positions beneath them.
        SectionTitle(
            stringResource(R.string.finance_positions),
            Modifier.padding(top = Spacing.small)
        )
    }
    item(key = "category-filter") {
        LazyRow(
            contentPadding = PaddingValues(horizontal = 0.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier.padding(bottom = 6.dp)
        ) {
            item {
                SelectionChip(
                    selected = active.isEmpty(),
                    onClick = onAll,
                    label = { Text(stringResource(R.string.finance_filter_all), style = MaterialTheme.typography.labelMedium) },
                )
            }
            item { CategoryChip("sets",  R.string.finance_filter_sets,     active, toggleOn) }
            item { CategoryChip("parts", R.string.finance_filter_parts,    active, toggleOn) }
            item { CategoryChip("figs",  R.string.finance_filter_minifigs, active, toggleOn) }
        }
    }
}

/** A chip of the filter bar — three callers, one look. */
@Composable
private fun CategoryChip(
    key: String,
    @androidx.annotation.StringRes text: Int,
    active: Set<String>,
    toggleOn: (String) -> Unit,
) {
    SelectionChip(
        selected = key in active,
        onClick = { toggleOn(key) },
        label = { Text(stringResource(text), style = MaterialTheme.typography.labelMedium) },
    )
}

/** Wide enough for „Kaufpreis CHF 10'000.00“ in German at 100 %; longer labels wrap instead of squeezing the name. */
private val PRICE_COLUMN_MAX = 168.dp
