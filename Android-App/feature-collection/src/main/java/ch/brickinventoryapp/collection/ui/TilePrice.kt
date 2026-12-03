package ch.brickinventoryapp.collection.ui

import ch.brickinventoryapp.model.domain.GainRowView
import ch.brickinventoryapp.model.domain.Money

/**
 * Amount and P&L of a set for the gallery tile. [source] is the server's
 * tile_source ("market"/"purchase"): without a market price it delivers the purchase price as the amount.
 */
public data class TilePrice(val amount: Money?, val pnlPct: Double?, val source: String? = null)

/**
 * One value per set from /finance/pnl. The server calculates amount and P&L (tile_price,
 * tile_pnl_pct) — the same number as in the web, in the household too; the app only shows it.
 */
internal fun tilePrices(rows: List<GainRowView>): Map<String, TilePrice> =
    rows.groupBy { it.setNumber }.mapValues { (_, z) -> z[0].let { TilePrice(it.tilePrice, it.tilePnlPct, it.tileSource) } }

/**
 * The tile's amount: always the market price, never the purchase price. Tiles that
 * switched silently between both made neighbors incomparable; the server marks its
 * purchase-price fallback with source "purchase".
 */
internal fun tileMarketPrice(price: TilePrice?): Money? =
    price?.takeIf { it.source != "purchase" }?.amount?.takeIf { it.positive }
