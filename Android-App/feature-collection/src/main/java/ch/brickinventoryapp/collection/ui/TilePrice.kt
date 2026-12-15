package ch.brickinventoryapp.collection.ui

import ch.brickinventoryapp.model.domain.GainRowView
import ch.brickinventoryapp.model.domain.TilePrice

/**
 * One value per set from /finance/pnl. The server calculates amount and P&L (tile_price,
 * tile_pnl_pct) — the same number as in the web, in the household too; the app only shows it.
 */
internal fun tilePrices(rows: List<GainRowView>): Map<String, TilePrice> =
    rows.groupBy { it.setNumber }.mapValues { (_, z) -> z[0].let { TilePrice(it.tilePrice, it.tilePnlPct, it.tileSource) } }
