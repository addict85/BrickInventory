package ch.brickinventoryapp.uiinventory

import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import ch.brickinventoryapp.contract.FinanceOverviewResponse
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.decodeCompleted
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uiinventory.finances.FinanceDetails
import ch.brickinventoryapp.uiinventory.finances.FinanceHero
import ch.brickinventoryapp.uiinventory.finances.financeGrandTotal
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The app does not recompute any money amounts — it shows what the server delivers.
 *
 * ── What this check does NOT flag ─────────────────────────────────────
 * Sums over quantities (`sumOf { it.quantity }`). Those are display: „x7“
 * next to a row. Only where MONEY is summed does a second version of a
 * business rule arise.
 *
 * Counter-check (patch finance-total-summed-in-app): the total card adds the
 * three sections itself → red “the cards and the total show the server's numbers”.
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w411dp-h891dp-port-xxhdpi")
class ClientRendersOnlyTest {

    @get:Rule
    val compose = createComposeRule()

    /**
     * Cards, note, price range and grand total show the overview's numbers: each one carries a value
     * of its own, and the rows below would sum to none of them.
     */
    @Test
    fun `the cards and the total show the server's numbers`() {
        val overview = decodeCompleted(
            FinanceOverviewResponse.serializer(),
            """{"success": true, "currency": "CHF",
            "cards": {"cost_basis": 1500.01, "market_value": 1712.02, "pnl_amount": 212.01, "pnl_percent": 14.1,
                      "total_paid": 1680.03, "total_market_value": 1719.04, "cost_partial": true, "value_partial": true},
            "positions": {"total": 3, "valued": 2, "without_market_price": 1, "without_purchase_price": 0,
                          "estimated_purchase_prices": 0, "foreign_currency_purchases": 0},
            "excluded": {"without_market_price_cost": 180.05, "without_purchase_price_value": 0},
            "sections": {"sets": {"purchase": 1680.03, "value": 1719.06}, "parts": {"purchase": 0, "value": 0.07},
                         "figs": {"purchase": 0, "value": 0.08}},
            "price_range": {"min": 1600.09, "avg": 1712.02, "max": 1840.1}}"""
        ).asView()
        compose.setContent {
            BrickInventoryManagerTheme {
                LazyColumn {
                    item { FinanceHero(overview) { "CHF ${it?.toCents()?.toPlainString()}" } }
                    item { FinanceDetails(overview, { "CHF ${it?.toCents()?.toPlainString()}" }) { "" } }
                    financeGrandTotal(overview) { "CHF ${it?.toCents()?.toPlainString()}" }
                }
            }
        }
        compose.waitForIdle()
        // The purchase sums and the range stand folded; opened, they show the server's numbers too.
        compose.onNode(isToggleable()).performClick()
        compose.waitForIdle()
        assertEquals(
            "the grand total is the server's",
            1,
            compose.onAllNodesWithText("CHF 1719.04", useUnmergedTree = true).fetchSemanticsNodes().size
        )
        for (amount in listOf("1500.01", "1712.02", "1680.03", "1600.09", "1840.10", "1719.06", "0.07", "0.08"))
            assertTrue(
                "CHF $amount is missing",
                compose.onAllNodesWithText("CHF $amount", substring = true, useUnmergedTree = true)
                    .fetchSemanticsNodes().isNotEmpty()
            )
        assertEquals(
            "market value in its card and as the range's average",
            2,
            compose.onAllNodesWithText("CHF 1712.02", useUnmergedTree = true).fetchSemanticsNodes().size
        )
    }
}
