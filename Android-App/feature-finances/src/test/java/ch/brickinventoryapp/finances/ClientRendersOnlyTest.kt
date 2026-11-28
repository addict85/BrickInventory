package ch.brickinventoryapp.finances

import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.testPartsValuationResponse
import ch.brickinventoryapp.contract.testing.testPnlResponse
import ch.brickinventoryapp.contract.testing.testPnlTotals
import ch.brickinventoryapp.contract.testing.testValuationResponse
import ch.brickinventoryapp.finances.ui.financeTotals
import ch.brickinventoryapp.finances.ui.screens.financeGrandTotal
import ch.brickinventoryapp.finances.ui.screens.financeSummaryCards
import ch.brickinventoryapp.testing.Sources
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.math.BigDecimal

/**
 * The app does not recompute any money amounts — it shows what the server delivers.
 *
 * ── What this check does NOT flag ─────────────────────────────────────
 * Sums over quantities (`sumOf { it.quantity }`). Those are display: „x7“
 * next to a row. Only where MONEY is summed does a second version of a
 * business rule arise.
 *
 * Counter-check (counter-checks/finance-total-summed-in-app.patch): the total card calls
 * financeTotals without pnl → red “the total value comes from the server”.
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w411dp-h891dp-port-xxhdpi")
class ClientRendersOnlyTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `the UI sums no money amounts itself`() {
        val files = Sources.below("ui")
        val money = Regex("""sumOf\s*\{[^}]{0,120}?\.(price|Price|value|Value|total|Total|purchase|Purchase)\w*""")
        val hits = mutableListOf<String>()
        // Lower bound: a file scan that finds nothing lets
        // every batch check below it pass silently.
        check(files.size >= 20) {
            "Too few Kotlin files under ui/ (${files.size}) — path outdated?"
        }
        for (f in files) {
            val code = Sources.strip(f.readText())
            for (m in money.findAll(code)) {
                val row = code.substring(0, m.range.first).count { it == '\n' } + 1
                hits += "${f.name}:$row — ${m.value.take(60)}"
            }
        }
        assert(hits.isEmpty()) {
            "The UI forms a money sum itself:\n  " + hits.joinToString("\n  ") +
                "\nThe server delivers such sums ready-made (total_value, totals.grand_total). " +
                "Two ways of calculating mean two results as soon as the rule changes."
        }
    }

    /** Both cards show the server's grand_total, not the app's own sum of what it happens to have loaded. */
    @Test
    fun `the total value comes from the server`() {
        val valuation = testValuationResponse(success = true).asView()
        val parts = testPartsValuationResponse(success = true, totalValue = "0.20").asView()
        val pnl = testPnlResponse(success = true, totals = testPnlTotals(purchase = "0.00", current = "0.00", grandTotal = "4894.77")).asView()
        assertEquals(0, BigDecimal("4894.77").compareTo(financeTotals(valuation, parts, null, pnl).total))
        compose.setContent {
            BrickInventoryManagerTheme {
                LazyColumn {
                    financeSummaryCards(valuation, parts, null, pnl) { "CHF $it" }
                    financeGrandTotal(valuation, parts, null, pnl) { "CHF $it" }
                }
            }
        }
        compose.waitForIdle()
        assertEquals("header and total card show the server's total value", 2,
            compose.onAllNodesWithText("CHF 4894.77", useUnmergedTree = true).fetchSemanticsNodes().size)
    }
}
