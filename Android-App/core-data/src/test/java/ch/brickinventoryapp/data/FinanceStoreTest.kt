package ch.brickinventoryapp.data

import ch.brickinventoryapp.data.testing.PathServer
import ch.brickinventoryapp.data.testing.TestStore
import ch.brickinventoryapp.data.testing.testFinancesRepository
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The finance tab reads its own scope from the store: what a refresh brought stays visible
 * without a connection and through a server error; selected accounts never land in it.
 *
 * Counter-checks (counter-checks/, :core-data:testDebugUnitTest):
 *   finance-history-without-period   observeHistory() without the period filter → red
 *                                    „each period of the history …“
 *   finance-accounts-into-store      refreshValuation() asks with accounts and stores them → red
 *                                    „selected accounts never reach the store“
 */
class FinanceStoreTest {

    private fun history(change: Double) =
        """{"success":true,"currency":"CHF","period":"week","points":[],"y_axis":[],"period_change_pct":$change}"""

    private val paths = PathServer(
        "/api/v2/finance/valuation" to """{"success":true,"currency":"CHF","sets":[{"set_number":"75192-1","name":"Falke"}]}""",
        "/api/v2/finance/pnl" to """{"success":true,"currency":"CHF","totals":{"purchase":"700.00","current":"800.00"},"sets":[
            {"set_number":"75192-1","quantity":1,"current_price":800,"tile_price":812.5}]}""",
        "/api/v2/finance/portfolio-history" to history(2.5),
        "/api/v2/stats" to """{"success":true,"stats":{"total_sets":2,"total_quantity":2,"total_pieces":0,"total_instructions":0,
            "total_parts":0,"total_minifigs":0}}""",
    )
    private val repo = testFinancesRepository(paths.onTick(), TestStore())

    @After
    fun tearDown() = paths.server.shutdown()

    @Test
    fun `what a refresh brought is shown from the store, also through a server error`() = runBlocking {
        assertNull("never loaded", repo.observeValuation().first().state)
        assertEquals(Outcome.Success(Unit), repo.refreshValuation())
        assertEquals(Outcome.Success(Unit), repo.refreshProfit())
        assertEquals(Outcome.Success(Unit), repo.refreshStats())
        paths.codes["/api/v2/finance/valuation"] = 500
        assertTrue(repo.refreshValuation() is Outcome.Failure)
        assertEquals("75192-1", repo.observeValuation().first().single?.sets?.single()?.setNumber)
        assertEquals(Money.from(812.5), repo.observeProfit().first().single?.sets?.single()?.tilePrice)
        assertEquals(2, repo.observeStats().first().single?.totalSets)
    }

    @Test
    fun `each period of the history is stored for itself`() = runBlocking {
        repo.refreshHistory("week")
        paths.responses["/api/v2/finance/portfolio-history"] = history(9.0)
        repo.refreshHistory("month")
        assertEquals(2.5, repo.observeHistory("week").first().single?.changePercent)
        assertEquals(9.0, repo.observeHistory("month").first().single?.changePercent)
        assertNull("a period never fetched has no row", repo.observeHistory("year").first().single)
    }

    @Test
    fun `selected accounts never reach the store`() = runBlocking {
        val r = repo.getValuation(AccountSelection.from("own"))
        assertTrue(r is Outcome.Success)
        assertTrue("accounts=own" in paths.requestsTo("/finance/valuation").single())
        assertNull(repo.observeValuation().first().single)
        repo.refreshValuation()
        assertTrue("own scope without accounts", "accounts=" !in paths.requestsTo("/finance/valuation").last())
    }
}
