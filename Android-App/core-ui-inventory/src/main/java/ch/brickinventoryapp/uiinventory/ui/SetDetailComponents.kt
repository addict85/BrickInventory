package ch.brickinventoryapp.uiinventory.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.PricePerStateView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.LabelAndValue
import ch.brickinventoryapp.ui.components.SectionTitle
import ch.brickinventoryapp.ui.components.announce
import ch.brickinventoryapp.ui.components.largeFont
import ch.brickinventoryapp.ui.theme.AppCard
import ch.brickinventoryapp.ui.theme.LocalAccentSurfaces
import ch.brickinventoryapp.ui.theme.LocalStatusColors
import ch.brickinventoryapp.ui.theme.ReadingWidth
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.centeredUntil
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.ui.util.fmtPercent

// Shared detail composables, price chart and purchase-price capture row: set,
// wishlist, parts and finance views all show them the same way, hence in core-ui.
// ── Shared composables ─────────────────────────────────────────────────────────

/**
 * A piece of information in a detail page's key-figures area: label, then the value in
 * bold („Jahr 2017“). As text in [MetricsSeries], not as a raised pill — that
 * looked tappable.
 */
@Composable
public fun StatChip(label: String, value: String) {
    Text(
        androidx.compose.ui.text.buildAnnotatedString {
            append(label)
            append(' ')
            pushStyle(androidx.compose.ui.text.SpanStyle(fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface))
            append(value)
            pop()
        },
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

@Composable
public fun SectionCard(
    title: String,
    /** Without one, if the list itself has a margin: otherwise the card stood narrower than its neighbors. */
    outerGap: Boolean = true,
    content: @Composable ColumnScope.() -> Unit,
) {
    // The card limits the width, not every element inside it: otherwise values, fields
    // and buttons on the tablet ended at different points in the middle of the card. In a
    // single column, the column is the limit; narrower, the card stood centered inside a margin.
    val width = if (LocalColumnMap.current) Modifier.fillMaxWidth() else Modifier.centeredUntil(ReadingWidth.form)
    AppCard(
        width
            .then(if (outerGap) Modifier.padding(horizontal = Spacing.large, vertical = Spacing.tiny) else Modifier)
    ) {
        Column(Modifier.padding(horizontal = Spacing.large, vertical = Spacing.medium)) {
            SectionTitle(title, Modifier.padding(bottom = Spacing.small))
            content()
        }
    }
}

/** true in one column of the two-column tablet layout: [SectionCard] then takes its full width. */
public val LocalColumnMap: ProvidableCompositionLocal<Boolean> = staticCompositionLocalOf { false }

@Composable
public fun DetailRow2(label: String, value: String) {
    LabelAndValue(label, value, Modifier.padding(vertical = Spacing.tiny))
}

/** Width of the price lines: 3 px were barely a stroke on a high-density phone. */
internal val PRICE_LINE_WIDTH = 2.dp

/**
 * Market price and development per condition. A row only appears when the server
 * knows a capture for that condition; without a market or purchase price the
 * percentage stays empty, instead of computing against nothing.
 */
@Composable
public fun MarketPriceByCondition(
    byCondition: PricePerStateView,
    currency: CurrencyCode,
) {
    val rows = byCondition.present()
    if (rows.isEmpty()) return
    val labelNew  = stringResource(R.string.condition_new)
    val labelUsed = stringResource(R.string.condition_used)
    val marketLabel = stringResource(R.string.detail_section_market)

    val large = largeFont()
    Column(Modifier.fillMaxWidth()) {
        rows.forEach { (cond, data) ->
            val label = if (cond == Condition.USED) labelUsed else labelNew
            val name: @Composable (Modifier) -> Unit = { m ->
                Text(
                    "$marketLabel ($label)",
                    modifier = m,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            val value: @Composable () -> Unit = {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.small)
                ) {
                    // The price in text color instead of primary: in „`noppe`“ primary was red, a price
                    // looked like an error. Without a price, a word instead of a dash.
                    val market = data.marketPrice
                    if (market != null) {
                        Text(
                            fmtMoney(market, currency),
                            fontWeight = FontWeight.Bold,
                            style = MaterialTheme.typography.bodyMedium,
                            maxLines = 1,
                            softWrap = false
                        )
                    } else {
                        Text(
                            stringResource(R.string.gallery_card_no_market),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    data.pnlPct?.let { PnlBadge(it) }
                }
            }
            // Like LabelAndValue: stacked with large text.
            if (large) {
                Column(Modifier.fillMaxWidth().padding(vertical = Spacing.tiny)) {
                    name(Modifier)
                    value()
                }
            } else {
                Row(
                    Modifier.fillMaxWidth().padding(vertical = Spacing.tiny),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    name(Modifier.weight(1f))
                    value()
                }
            }
        }
    }
}

/**
 * „Preis wird geladen“ — spinner and text side by side, one implementation for
 * market price, price history and the manual-parts detail, so the next
 * change doesn't have to hunt through three spots.
 */
@Composable
public fun PriceLoadsRow(modifier: Modifier = Modifier) {
    Row(
        modifier,
        horizontalArrangement = Arrangement.spacedBy(Spacing.small),
        verticalAlignment = Alignment.CenterVertically
    ) {
        CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
        Text(
            stringResource(R.string.detail_price_loading),
            Modifier.announce(),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

/** Percentage badge — green in the positive, error color in the negative. */
@Composable
public fun PnlBadge(
    pct: Double,
    /** The same value in money; with it the badge says how much, not just how strongly. */
    amount: String? = null,
) {
    val color = when {
        pct > 0 -> LocalStatusColors.current.success
        pct < 0 -> MaterialTheme.colorScheme.error
        else    -> MaterialTheme.colorScheme.onSurfaceVariant
    }
    Surface(shape = Shapes.chip, color = color.copy(alpha = 0.12f)) {
        Text(
            if (amount != null) "$amount · ${fmtPercent(pct)}" else fmtPercent(pct),
            color = color,
            fontWeight = FontWeight.Bold,
            style = MaterialTheme.typography.labelMedium,
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp)
        )
    }
}

/** How the three value tiles stand: side by side, market value above the other two, or stacked. */
internal enum class TileArrangement { THREE, ONE_VIA_TWO, STACKED }

/**
 * The arrangement where the widest amount ([demand], including inner padding) fits
 * on one line in its tile. Decided by measuring rather than by font
 * size: „CHF 1’712.40“ already didn't fit a third at 100% on 360 dp.
 */
internal fun tileArrangement(width: Dp, demand: Dp, spacing: Dp): TileArrangement = when {
    demand <= (width - spacing * 2) / 3 -> TileArrangement.THREE
    demand <= (width - spacing) / 2 -> TileArrangement.ONE_VIA_TWO
    else -> TileArrangement.STACKED
}

/**
 * Market value, purchase price and P&L at the top of every detail page, in every theme: the question „what is
 * it worth?“ is answered by the page first. An amount never wraps; if the width doesn't suffice, first the
 * market value moves above the other two, then everything stacks. Tiles of a row are equally high.
 */
@Composable
public fun ValueTiles(
    market: String,
    purchase: String,
    pnl: Double?,
    modifier: Modifier = Modifier,
    pnlAmount: String? = null,
    /** Names the condition the price is for („Marktpreis · Neuware“), as the web does. */
    marketLabel: String = stringResource(R.string.detail_section_market),
) {
    val colors = MaterialTheme.colorScheme
    val accent = LocalAccentSurfaces.current
    val status = LocalStatusColors.current
    // Amount and percentage as in finances („+CHF 112.50 · +16.1 %“), not just percentage.
    val pnlParts = pnl?.let { listOfNotNull(pnlAmount, fmtPercent(it)) } ?: listOf("—")
    val pnlSingleLine = pnlParts.joinToString(" · ")
    val marketTile: @Composable (Modifier) -> Unit = { m ->
        ValueTile(marketLabel, market, accent.market, accent.onMarket, m)
    }
    // Purchase price and P&L built the same way (surface with border), the market value highlighted alone:
    // three card styles side by side looked arbitrary. The status colors only hold 4.5:1 on surface.
    val purchaseTile: @Composable (Modifier) -> Unit = { m ->
        ValueTile(
            stringResource(R.string.detail_purchase_price),
            purchase,
            accent.purchase,
            accent.onPurchase,
            m,
            edge = colors.outlineVariant
        )
    }
    val pnlTile: @Composable (Modifier, String) -> Unit = { m, pnlText ->
        // Only the number in green or red: the label in a status color read like a verdict.
        ValueTile(
            stringResource(R.string.detail_pnl_tile),
            pnlText,
            colors.surface,
            when { pnl == null -> colors.onSurfaceVariant
                pnl < 0 -> status.error
                else -> status.success },
            m,
            edge = colors.outlineVariant,
            labelColor = colors.onSurfaceVariant
        )
    }
    val meter = androidx.compose.ui.text.rememberTextMeasurer()
    val style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
    val density = androidx.compose.ui.platform.LocalDensity.current
    BoxWithConstraints(modifier.fillMaxWidth()) {
        fun width(text: String) = with(density) {
            meter.measure(text, style, softWrap = false, maxLines = 1).size.width.toDp()
        } + Spacing.medium * 2 + 2.dp
        val demand = listOf(market, purchase, pnlSingleLine).maxOf { width(it) }
        // If „amount · percent“ doesn't even fit the full width, both go stacked.
        val pnlText = if (width(pnlSingleLine) > maxWidth) pnlParts.joinToString("\n") else pnlSingleLine
        val spacing = Spacing.small
        val equalHeight = Modifier.fillMaxWidth().height(IntrinsicSize.Min)
        when (tileArrangement(maxWidth, demand, spacing)) {
            TileArrangement.THREE -> Row(equalHeight, horizontalArrangement = Arrangement.spacedBy(spacing)) {
                marketTile(Modifier.weight(1f).fillMaxHeight())
                purchaseTile(Modifier.weight(1f).fillMaxHeight())
                pnlTile(Modifier.weight(1f).fillMaxHeight(), pnlText)
            }
            TileArrangement.ONE_VIA_TWO -> Column(verticalArrangement = Arrangement.spacedBy(spacing)) {
                marketTile(Modifier.fillMaxWidth())
                Row(equalHeight, horizontalArrangement = Arrangement.spacedBy(spacing)) {
                    purchaseTile(Modifier.weight(1f).fillMaxHeight())
                    pnlTile(Modifier.weight(1f).fillMaxHeight(), pnlText)
                }
            }
            TileArrangement.STACKED -> Column(verticalArrangement = Arrangement.spacedBy(spacing)) {
                marketTile(Modifier.fillMaxWidth())
                purchaseTile(Modifier.fillMaxWidth())
                pnlTile(Modifier.fillMaxWidth(), pnlText)
            }
        }
    }
}

/** A tile of the value row: label small, amount large, never wrapping within the amount. */
@Composable
private fun ValueTile(
    label: String,
    value: String,
    surface: Color,
    font: Color,
    modifier: Modifier = Modifier,
    edge: Color? = null,
    labelColor: Color = font
) {
    Column(
        modifier
            .clip(Shapes.bar)
            .background(surface)
            .then(if (edge != null) Modifier.border(1.dp, edge, Shapes.bar) else Modifier)
            .padding(Spacing.medium)
            .semantics(mergeDescendants = true) {},
    ) {
        Text(label, color = labelColor, style = MaterialTheme.typography.labelMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
        // Line breaks only where the caller sets them: an amount never wraps on its own.
        Text(
            value,
            color = font,
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            maxLines = value.count { it == '\n' } + 1,
            softWrap = false
        )
    }
}
