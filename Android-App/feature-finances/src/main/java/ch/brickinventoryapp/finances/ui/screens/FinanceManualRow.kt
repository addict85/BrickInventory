package ch.brickinventoryapp.finances.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.LabelAndValue
import ch.brickinventoryapp.ui.components.quantity
import ch.brickinventoryapp.ui.components.readAloudAs
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uiinventory.ui.ConditionBadges
import ch.brickinventoryapp.uiinventory.ui.FinanceImage
import ch.brickinventoryapp.uiinventory.ui.PnlBadge
import ch.brickinventoryapp.uiinventory.ui.quantityManual
import coil3.ImageLoader

@Composable
internal fun ManualFinanceRow(
    imageUrl: String?,
    imageLoader: ImageLoader,
    /** Opens the detail dialog — analogous to the set row, which leads to the screen. */
    onClick: (() -> Unit)? = null,
    title: String,
    blId: String,
    quantity: Int,
    priceStr: String,
    /**
     * Purchase price of this entry, already formatted; null = none on record. As in the set row
     * (FinanceSections.kt) and in both tables of the web app (`public/js/finance-rows.js`, `purchase_price`),
     * so that the rows say the same amount of information.
     */
    purchaseStr: String? = null,
    /** Set with several copies: [purchaseStr] is their total, this the price of one. */
    purchaseEach: String? = null,
    /** State of this entry; null = item without entries. */
    condition: Condition? = null,
    /** Trend against the purchase price of this entry (from the server, pnl_percent). */
    pnlPercent: Double? = null,
) {
    // Two cards instead of one with `enabled`: Material3 has its own overload
    // for the clickable card, and a Card with onClick = {} would look the
    // same but would also give ripple and a role description where there
    // is nothing to click.
    val cardModifier = Modifier.fillMaxWidth()
    val cardShape = Shapes.bar
    val cardColors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
    val cardElevation = CardDefaults.cardElevation(defaultElevation = Shapes.cardElevation)
    val content: @Composable ColumnScope.() -> Unit = {
        Row(Modifier.padding(Spacing.medium), verticalAlignment = Alignment.CenterVertically) {
            FinanceImage(imageUrl, imageLoader, title)
            Spacer(Modifier.width(Spacing.medium))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(
                    title,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 2,
                    style = MaterialTheme.typography.bodyMedium
                )
                Text(
                    blId,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                if (quantity > 1) {
                    Text(
                        quantityManual(quantity),
                        Modifier.readAloudAs(quantity(quantity)),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                // With several rows of the same item, the badge is the
                // only distinguishing feature.
                condition?.let {
                    Box(Modifier.padding(top = Spacing.hairline)) { ConditionBadges(listOf(it)) }
                }
            }
            Spacer(Modifier.width(Spacing.small))
            Column(horizontalAlignment = Alignment.End) {
                // An amount, not an action: primary blue appears only on links and buttons.
                Text(
                    priceStr,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                    style = MaterialTheme.typography.bodyMedium,
                    maxLines = 1,
                    softWrap = false
                )
                // The same spot and the same label as in the
                // set row (FinanceSections.kt) — both tables should
                // look the same, and in the web app they do.
                purchaseStr?.let {
                    Text(
                        purchaseLabel(it, purchaseEach),
                        style = MaterialTheme.typography.bodySmall,
                        textAlign = TextAlign.End,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                // Trend as with the sets — against the purchase price of this
                // entry, computed on the server.
                pnlPercent?.let {
                    Box(Modifier.padding(top = Spacing.hairline)) { PnlBadge(it) }
                }
            }
        }
    }

    if (onClick != null) {
        Card(
            onClick = onClick,
            modifier = cardModifier,
            shape = cardShape,
             colors = cardColors,
            elevation = cardElevation,
            content = content
        )
    } else {
        Card(
            modifier = cardModifier,
            shape = cardShape,
             colors = cardColors,
            elevation = cardElevation,
            content = content
        )
    }
}

@Composable
internal fun SubtotalRow(label: String, value: String) {
    LabelAndValue(
        label,
        value,
        Modifier.padding(horizontal = Spacing.tiny, vertical = Spacing.tiny),
        style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold)
    )
}

@Composable
internal fun PriceColumn(label: String, value: String, color: androidx.compose.ui.graphics.Color = MaterialTheme.colorScheme.onPrimary) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(label, style = MaterialTheme.typography.bodySmall, color = color)
        Text(value, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium, color = color)
    }
}

/**
 * As on the web: „Kaufpreis CHF 800.00 (je CHF 400.00)“, one word for one price. The bracket
 * goes on its own line: on one line it squeezed the set's name into single letters.
 */
@Composable
internal fun purchaseLabel(total: String, each: String?): String =
    if (each != null) {
        stringResource(R.string.finance_purchase_total, total, each)
    } else {
        stringResource(R.string.finance_purchase_short, total)
    }
