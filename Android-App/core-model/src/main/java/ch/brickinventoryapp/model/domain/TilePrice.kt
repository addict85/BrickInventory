package ch.brickinventoryapp.model.domain

/**
 * Amount and P&L of a set for the gallery tile. [source] is the server's
 * tile_source ("market"/"purchase"): without a market price it delivers the purchase price as the amount.
 */
public data class TilePrice(val amount: Money?, val pnlPct: Double?, val source: String? = null)
