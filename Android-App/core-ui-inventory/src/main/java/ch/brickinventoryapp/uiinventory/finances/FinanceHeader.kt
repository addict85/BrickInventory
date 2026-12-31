package ch.brickinventoryapp.uiinventory.finances

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.expandable
import ch.brickinventoryapp.ui.components.largeFont
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uiinventory.ui.PnlBadge
import ch.brickinventoryapp.uiinventory.ui.PriceSourceLine
import java.time.Instant

/*
 * The finance page's key figures as the server computed them (/finance/overview): one leading pair
 * (market value and profit) and, folded below, the purchase sums with their note and today's price
 * range — in the order and wording of the web page. Nothing is summed or chosen here; the app only formats.
 */

/** Market value and profit: the figures a glance at the page is for. */
@Composable
public fun FinanceHero(o: FinanceOverviewView, fmtValue: (Money?) -> String) {
    val c = o.cards
    val missing = o.positions.withoutMarketPrice
    Column {
        CardPair({ modifier ->
            StatCard(
                modifier,
                stringResource(if (c.valuePartial) R.string.finance_stat_value_basis else R.string.finance_stat_value),
                when {
                    c.marketValue.tenThousandths > 0 -> fmtValue(c.marketValue)
                    missing > 0 -> pluralStringResource(R.plurals.finance_price_missing, missing, missing)
                    else -> DASH
                },
                when {
                    !(c.marketValue.tenThousandths > 0) -> null
                    c.valuePartial -> stringResource(R.string.finance_stat_value_of, fmtValue(c.totalMarketValue))
                    else -> stringResource(R.string.finance_stat_value_hint)
                },
                highlighted = true
            )
        }) { modifier -> PnlCard(modifier, o, fmtValue) }
        if (c.marketValue.tenThousandths > 0) PriceSourceLine(o.priceService, o.olderPriceService)
    }
}

/** Two cards of one height side by side; at a large font below each other, where half the width broke the amounts. */
@Composable
private fun CardPair(first: @Composable (Modifier) -> Unit, second: @Composable (Modifier) -> Unit) {
    if (largeFont()) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
            first(Modifier.fillMaxWidth())
            second(Modifier.fillMaxWidth())
        }
    } else {
        Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(Spacing.small)) {
            first(Modifier.weight(1f).fillMaxHeight())
            second(Modifier.weight(1f).fillMaxHeight())
        }
    }
}

/** The purchase sums, the note on what they cover and the price range, folded behind one row. */
@Composable
public fun FinanceDetails(o: FinanceOverviewView, fmtValue: (Money?) -> String, fmtDate: (Instant) -> String) {
    val c = o.cards
    var open by rememberSaveable { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp)
                .expandable(open) { open = it },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                stringResource(R.string.finance_details),
                Modifier.weight(1f),
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold
            )
            Icon(
                if (open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        if (!open) return@Column
        Text(
            stringResource(R.string.finance_details_hint),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        CardPair({ modifier ->
            StatCard(
                modifier,
                stringResource(if (c.costPartial) R.string.finance_stat_purchase_basis else R.string.finance_stat_purchase),
                c.costBasis?.let(fmtValue) ?: DASH,
                stringResource(R.string.finance_stat_purchase_hint)
            )
        }) { modifier ->
            StatCard(
                modifier,
                stringResource(R.string.finance_stat_paid),
                if (c.totalPaid.tenThousandths > 0) fmtValue(c.totalPaid) else DASH,
                if (o.positions.foreignCurrencyPurchases > 0) {
                    pluralStringResource(
                        R.plurals.finance_foreign_currency,
                        o.positions.foreignCurrencyPurchases,
                        o.positions.foreignCurrencyPurchases
                    )
                } else {
                    stringResource(R.string.finance_stat_paid_hint)
                }
            )
        }
        FinanceBasisNote(o, fmtValue)
        o.priceRange?.takeIf { it.avg.tenThousandths > 0 }?.let { range ->
            PriceRangeCard(range.min, range.avg, range.max, o.pricesOldestAt?.let(fmtDate), fmtValue)
        }
    }
}

/** P&L as the badge with the amount against the purchase price; without a basis what it needs. */
@Composable
private fun PnlCard(modifier: Modifier, o: FinanceOverviewView, fmtValue: (Money?) -> String) {
    val pct = o.cards.pnlPercent
    val amount = o.cards.pnlAmount
    StatFrame(modifier, stringResource(R.string.finance_stat_pnl), highlighted = false) {
        if (pct == null || amount == null) {
            Text(DASH, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleLarge)
            Text(
                stringResource(R.string.finance_stat_pnl_needs),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        } else {
            PnlBadge(pct)
            val signed = (if (amount.tenThousandths >= 0) "+" else "−") + fmtValue(Money(kotlin.math.abs(amount.tenThousandths)))
            Text(
                stringResource(R.string.finance_pnl_vs_purchase, signed),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

@Composable
private fun StatCard(modifier: Modifier, label: String, value: String, sub: String?, highlighted: Boolean = false) {
    StatFrame(modifier, label, highlighted) {
        Text(
            value,
            fontWeight = FontWeight.SemiBold,
            style = MaterialTheme.typography.titleLarge,
            color = if (highlighted) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurface
        )
        sub?.let {
            Text(
                it,
                style = MaterialTheme.typography.bodySmall,
                color = if (highlighted) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

/** The market value card stands out like `.fstat.hi` on the web; the others on the surface. */
@Composable
private fun StatFrame(modifier: Modifier, label: String, highlighted: Boolean, content: @Composable ColumnScope.() -> Unit) {
    val surface = if (highlighted) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface
    Card(
        modifier,
        shape = Shapes.bar,
        colors = CardDefaults.cardColors(containerColor = surface),
        elevation = CardDefaults.cardElevation(defaultElevation = Shapes.cardElevation)
    ) {
        Column(Modifier.padding(Spacing.medium), verticalArrangement = Arrangement.spacedBy(Spacing.hairline)) {
            Text(
                label,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.SemiBold,
                color = if (highlighted) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurfaceVariant
            )
            content()
        }
    }
}

/** What the cards leave out, under them like `#fin-basis` on the web; only when something is left out. */
@Composable
private fun FinanceBasisNote(o: FinanceOverviewView, fmtValue: (Money?) -> String) {
    val p = o.positions
    val parts = listOfNotNull(
        if (p.withoutMarketPrice > 0) {
            pluralStringResource(
                R.plurals.finance_basis_without_market,
                p.withoutMarketPrice,
                p.withoutMarketPrice,
                fmtValue(o.excluded.withoutMarketPriceCost)
            )
        } else {
            null
        },
        if (p.withoutPurchasePrice > 0) {
            pluralStringResource(
                R.plurals.finance_basis_without_purchase,
                p.withoutPurchasePrice,
                p.withoutPurchasePrice,
                fmtValue(o.excluded.withoutPurchasePriceValue)
            )
        } else {
            null
        },
        if (p.estimatedPurchasePrices > 0) {
            pluralStringResource(
                R.plurals.finance_basis_estimated,
                p.estimatedPurchasePrices,
                p.estimatedPurchasePrices
            )
        } else {
            null
        },
    )
    if (p.valued <= 0 || parts.isEmpty()) return
    InfoLine(Icons.Outlined.Info) {
        Text(
            pluralStringResource(R.plurals.finance_basis_calculated, p.total, p.valued, p.total),
            style = MaterialTheme.typography.bodySmall,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface
        )
        Text(
            parts.joinToString(" · "),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

/** „Stand von …“ over a stored overview: what shows is not from now. */
@Composable
public fun StoredOverviewNote(asOf: String) {
    InfoLine(Icons.Outlined.Schedule) {
        Text(
            stringResource(R.string.finance_as_of, asOf),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

@Composable
private fun InfoLine(icon: ImageVector, content: @Composable ColumnScope.() -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = Spacing.tiny), horizontalArrangement = Arrangement.spacedBy(Spacing.small)) {
        Icon(icon, null, Modifier.size(withFont(16.dp)), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.hairline), content = content)
    }
}

/** Lowest, average and highest market value of the cards' positions; the average is the market value. */
@Composable
private fun PriceRangeCard(min: Money, avg: Money, max: Money, oldest: String?, fmtValue: (Money?) -> String) {
    Card(
        Modifier.fillMaxWidth(),
        shape = Shapes.bar,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = Shapes.cardElevation)
    ) {
        Column(Modifier.padding(Spacing.medium), verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
            Text(
                stringResource(R.string.finance_range_label),
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            @OptIn(ExperimentalLayoutApi::class)
            FlowRow(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceAround,
                verticalArrangement = Arrangement.spacedBy(Spacing.small)
            ) {
                val color = MaterialTheme.colorScheme.onSurface
                PriceColumn(stringResource(R.string.finance_min_label), fmtValue(min), color)
                PriceColumn(stringResource(R.string.finance_avg_label), fmtValue(avg), color)
                PriceColumn(stringResource(R.string.finance_max_label), fmtValue(max), color)
            }
            oldest?.let {
                Text(
                    stringResource(R.string.finance_prices_oldest, it),
                    Modifier.align(Alignment.CenterHorizontally),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

private const val DASH = "—"
