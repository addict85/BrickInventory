package ch.brickinventoryapp.uiinventory.setdetail

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableIntState
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PriceHistoryView
import ch.brickinventoryapp.model.domain.SetPriceView
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.ErrorHint
import ch.brickinventoryapp.ui.components.ProductImage
import ch.brickinventoryapp.ui.components.SharedImage
import ch.brickinventoryapp.ui.components.movementReduced
import ch.brickinventoryapp.ui.sentence
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.fmtInt
import ch.brickinventoryapp.uiinventory.ui.MarketPriceByCondition
import ch.brickinventoryapp.uiinventory.ui.MetricsSeries
import ch.brickinventoryapp.uiinventory.ui.PriceChart
import ch.brickinventoryapp.uiinventory.ui.PriceLoadsRow
import ch.brickinventoryapp.uiinventory.ui.SectionCard
import ch.brickinventoryapp.uiinventory.ui.StatChipV2
import ch.brickinventoryapp.uiinventory.ui.ValueTiles
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.loading
import coil3.ImageLoader
import coil3.request.crossfade
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

// The parts of the set detail that the owner and a guest of a share see alike: image, figures, value tiles
// and price history. What changes the set (storage, quantity, alarm, own instructions) stays in its area.

/** Where the market price and its history stand: two fetches, each with its own loading and failure. */
public class PriceFetch(public val price: Load<*>, public val history: Load<*>)

/**
 * Market price per condition and history. The big price row no longer lives here: market,
 * purchase price and P&L sit in the value tiles above in every design, a row here
 * would repeat them with a percentage from the overall comparison above the per-condition rows.
 */
public fun LazyListScope.setDetailPriceSection(
    fetch: PriceFetch,
    price: SetPriceView?,
    history: PriceHistoryView?,
    currency: CurrencyCode,
    onAgain: () -> Unit,
) {
    if (price != null && !price.noPrice || fetch.price !is Load.Data) {
        item {
            // "Price history" as soon as a history exists: right above the card already sits
            // the "Market price" tile, the same title twice read like a duplicate.
            val priceHistory = history?.chart?.values?.isNotEmpty() == true || fetch.history.loading
            SectionCard(
                title = stringResource(if (priceHistory) R.string.detail_section_price_history else R.string.detail_section_market)
            ) {
                PriceCardContent(fetch, price, history, currency, onAgain)
            }
        }
    }
}

@Composable
private fun PriceCardContent(
    fetch: PriceFetch,
    price: SetPriceView?,
    history: PriceHistoryView?,
    currency: CurrencyCode,
    onAgain: () -> Unit,
) {
    val priceError = fetch.price as? Load.Failure
    if (fetch.price.loading && price == null) {
        PriceLoadsRow()
    } else if (price == null && priceError != null) {
        ErrorHint(priceError.message.sentence(), onAgain, priceError.kind)
    } else if (price != null && !price.noPrice) {
        // One row per condition, but only with more than one: with a single
        // condition, price and P&L would stand there again, same as the value tiles above.
        history?.byCondition?.let { byCond ->
            if (byCond.present().size > 1) MarketPriceByCondition(byCond, currency)
        }
        // Price and history are two fetches; the hint prevents the
        // chart from later jumping into the card with no explanation.
        val chart = history?.chart
        if (chart != null && chart.values.isNotEmpty()) {
            Spacer(Modifier.height(Spacing.small))
            PriceChart(chart, currency)
        } else if (fetch.history.loading) {
            Spacer(Modifier.height(Spacing.small))
            PriceLoadsRow()
        } else if (fetch.history is Load.Failure) {
            Spacer(Modifier.height(Spacing.small))
            ErrorHint(fetch.history.message.sentence(), onAgain, fetch.history.kind)
        }
    }
}

/** Value tiles above the details — in every design (ValueTiles, core-ui). */
public fun LazyListScope.setDetailValueTiles(set: SetView, price: SetPriceView?, pnlPct: Double?, fmtPrice: (Money?) -> String) {
    item(key = "wertkacheln") {
        // avg_price first: the market price is the plain average, not the quantity-weighted one.
        val marketPrice = price?.takeUnless { it.noPrice }?.let { it.avgPrice ?: it.qtyAvgPrice }
        val purchasePrice = set.displayPurchasePrice
        // The gain in money comes from the server (pnl_amount), like every other gain.
        val difference = price?.pnlAmount
        ValueTiles(
            // The same words as finances and watchlist instead of a dash that looked like a value.
            market = marketPrice?.let(fmtPrice) ?: stringResource(R.string.gallery_card_no_market),
            purchase = purchasePrice?.let(fmtPrice) ?: stringResource(R.string.detail_purchase_none),
            pnl = pnlPct,
            pnlAmount = difference?.let { (if (it.positive) "+" else "") + fmtPrice(it) },
            // The server prices the set in its stock condition; without one the plain word.
            marketLabel = stringResource(
                when (set.condition) {
                    Condition.NEW -> R.string.detail_market_new
                    Condition.USED -> R.string.detail_market_used
                    null -> R.string.detail_section_market
                }
            ),
            modifier = Modifier.padding(horizontal = Spacing.large).padding(bottom = Spacing.medium),
        )
    }
}

/** Metric chips: year, parts, minifigures, theme. */
public fun LazyListScope.setDetailStatChips(set: SetView) {
    // ── Quick-stat chips ───────────────────────────────────────────────
    item {
        val labelYear     = stringResource(R.string.detail_year)
        val labelPieces   = stringResource(R.string.detail_pieces)
        val labelMinifigs = stringResource(R.string.detail_minifigs)
        val labelTheme    = stringResource(R.string.detail_theme)
        val chips = buildList {
            set.year?.let     { add(labelYear     to "$it")  }
            set.pieces?.let   { add(labelPieces   to fmtInt(it)) }
            set.minifigs?.let { add(labelMinifigs to "$it")  }
            set.theme?.let    { add(labelTheme    to it)     }
        }
        if (chips.isNotEmpty()) {
            MetricsSeries(Modifier.padding(horizontal = Spacing.large).padding(bottom = Spacing.medium)) {
                chips.forEach { (label, value) -> StatChipV2(label = label, value = value) }
            }
        }
    }
}

/** The large set image with retry attempt and zoom trigger. */
public fun LazyListScope.setDetailHeroImage(
    set: SetView,
    imageUrl: String?,
    imageLoader: ImageLoader,
    /**
     * Retry attempt. As a MutableState and not an Int: the error branch
     * SETS it (`detailRetry.intValue = 1`) to make Coil try a second
     * time — a plain Int would only be a copy here.
     */
    detailRetry: MutableIntState,
    detailScope: CoroutineScope,
    onZoom: () -> Unit,
) {
    // ── Hero image card ────────────────────────────────────────────────
    item {
        Card(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.large, vertical = Spacing.medium),
            shape = Shapes.chip,
            elevation = CardDefaults.cardElevation(defaultElevation = Shapes.cardElevationHigh),
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
        ) {
            SharedImage(set.setNumber) { image ->
                ProductImage(
                    model = imageUrl?.let {
                        coil3.request.ImageRequest.Builder(LocalContext.current)
                            .data(it)
                            .memoryCacheKeyExtra("retry", detailRetry.intValue.toString())
                            .crossfade(!movementReduced())
                            .build()
                    },
                    imageLoader = imageLoader,
                    contentDescription = set.name,
                    onState = { st ->
                        if (st is coil3.compose.AsyncImagePainter.State.Error && detailRetry.intValue == 0) {
                            detailScope.launch {
                                kotlinx.coroutines.delay(1000)
                                detailRetry.intValue = 1
                            }
                        }
                    },
                    modifier = image
                        .fillMaxWidth()
                        .height(200.dp)
                        .clip(Shapes.chip)
                        .clickable(
                            enabled = imageUrl != null,
                            onClickLabel = stringResource(R.string.cd_image_enlarge),
                            role = Role.Button
                        ) { onZoom() },
                    contentScale = ContentScale.Fit,
                    fallbackSize = 64.dp,
                    // White background across the whole card width: the image otherwise stood narrower
                    // than its card, with hard edges on the left and right.
                    imageBackground = true,
                    innerGap = Spacing.medium,
                )
            }
        }
    }
}
