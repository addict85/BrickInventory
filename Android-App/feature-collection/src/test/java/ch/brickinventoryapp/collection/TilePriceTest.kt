package ch.brickinventoryapp.collection

import ch.brickinventoryapp.collection.ui.tilePrices
import ch.brickinventoryapp.contract.PnlSetRow
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.testPnlSetRow
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.TilePrice
import ch.brickinventoryapp.uiinventory.gallery.tileMarketPrice
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Price and P&L on the gallery tile: the server's tile_price, tile_pnl_pct and tile_source, shown as
 * they come (the app's own fallback calculation is gone).
 *
 * Counter-checks:
 *   S  (01.12.2026) tilePrices() from current_price instead of tile_price → red “the tile takes the
 *      server's amount and P&L” (800.0 instead of 812.5)
 *   Q  in tileMarketPrice() `source != "purchase"` dropped → red “the tile shows
 *      only market prices …” (180.0 instead of null); measured in the UI by
 *      patch tile-source-ignored
 */
class TilePriceTest {

    @Test
    fun `the tile takes the server's amount and P&L`() {
        // The old fields would give 800.0 and 14.3; the server weighted across the household.
        val p = tilePrices(
            listOf(
                testPnlSetRow(
                    setNumber = "75192-1",
                    quantity = 1,
                    currentPrice = 800.0,
                    baselinePrice = 700.0,
                    pnlPct = null,
                    baselinePnlPct = "14.3",
                    tilePrice = 812.5,
                    tilePnlPct = 16.1
                ),
                testPnlSetRow(
                    setNumber = "10294-1",
                    quantity = 1,
                    currentPrice = 0.0,
                    baselinePrice = null,
                    tilePrice = null,
                    tilePnlPct = -3.0
                ),
            )
        )
        assertEquals(TilePrice(Money.from(812.5), 16.1), p["75192-1"])
        assertEquals(TilePrice(null, -3.0), p["10294-1"])
    }

    @Test
    fun `the tile shows only market prices, never the purchase price`() {
        val p =
            tilePrices(
                listOf(
                    testPnlSetRow(
                        setNumber = "21318-1",
                        quantity = 1,
                        currentPrice = null,
                        baselinePrice = 180.0,
                        tilePrice = 180.0,
                        tileSource = "purchase"
                    )
                )
            )
        assertEquals(TilePrice(Money.from(180.0), null, "purchase"), p["21318-1"])
        assertNull(tileMarketPrice(p["21318-1"]))
        assertEquals(Money.from(812.5), tileMarketPrice(TilePrice(Money.from(812.5), 16.1, "market")))
        assertNull(tileMarketPrice(TilePrice(Money.from(0.0), null, "market")))
        assertNull(tileMarketPrice(null))
    }
}

/** The rows as the server sends them, mapped as in FinancesRepository. */
private fun tilePrices(z: List<PnlSetRow>) = tilePrices(z.map { it.asView() })
