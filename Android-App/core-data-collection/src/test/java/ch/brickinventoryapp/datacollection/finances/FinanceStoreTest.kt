package ch.brickinventoryapp.datacollection.finances

import ch.brickinventoryapp.datacollection.testing.testFinancesRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.TestStore
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.ChartPeriod
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * The finance tab reads its own scope from the store: what a refresh brought stays visible
 * without a connection and through a server error; selected accounts never land in it.
 *
 * Counter-checks (measured red as patches, :core-data:testDebugUnitTest):
 *   finance-history-without-period   observeOverview() without the period filter → red
 *                                    „each period of the overview …“
 *   finance-overview-not-stored      refreshOverview() fetches without storing → red
 *                                    „a stored overview stays through a server error …“
 *   finance-accounts-into-store      refreshValuation() asks with accounts and stores them → red
 *                                    „selected accounts never reach the store“
 *   D. wholeList(): stop after the first page → red „a long list is asked page by page“
 *   E. getPartsValuation() keeps the page instead of joining it (`{ _, page -> page }`) → red „sets, parts and
 *      minifigures are valued to their last page“ (2.1.2027)
 */
class FinanceStoreTest {

    private fun overview(marketValue: Double) = """{"success":true,"as_of":"2026-11-28T10:00:00.000Z","currency":"CHF",
        "prices_oldest_at":null,"cards":{"cost_basis":null,"market_value":$marketValue,"pnl_amount":null,"pnl_percent":null,
        "total_paid":0,"total_market_value":$marketValue,"cost_partial":false,"value_partial":false},
        "positions":{"total":1,"valued":0,"without_market_price":0,"without_purchase_price":1,"estimated_purchase_prices":0,
        "foreign_currency_purchases":0},"excluded":{"without_market_price_cost":0,"without_purchase_price_value":$marketValue},
        "sections":{"sets":{"purchase":0,"value":$marketValue},"parts":{"purchase":0,"value":0},"figs":{"purchase":0,"value":0}},
        "price_range":null,"chart":{"period":"week","resolution":"day","enough_history":false,"points":[],"x_ticks":[],
        "y_ticks":[],"reference_line":null,"change":null}}"""

    private val paths = PathServer(
        "/api/v2/finance/valuation" to """{"success":true,"currency":"CHF","sets":[{"set_number":"75192-1","name":"Falke"}]}""",
        "/api/v2/finance/pnl" to """{"success":true,"currency":"CHF","totals":{"purchase":"700.00","current":"800.00"},"sets":[
            {"set_number":"75192-1","quantity":1,"current_price":800,"tile_price":812.5}]}""",
        "/api/v2/finance/overview" to overview(812.5),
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
    fun `a long list is asked page by page and stored as one`() = runBlocking {
        fun page(number: String, next: String) =
            """{"success":true,"currency":"CHF","totals":{"purchase":"700.00","current":"900.00"},"next_cursor":$next,
                "sets":[{"set_number":"$number","quantity":1,"current_price":1}]}"""
        paths.priority = { _, path ->
            if ("/finance/pnl" !in path) null else 200 to if ("cursor=two" in path) page("10305-1", "null") else page("75192-1", "\"two\"")
        }
        assertEquals(Outcome.Success(Unit), repo.refreshProfit())
        assertEquals(listOf("75192-1", "10305-1"), repo.observeProfit().first().single?.sets?.map { it.setNumber })
        assertEquals(2, paths.requests.count { "page_size=500" in it })
    }

    @Test
    fun `sets, parts and minifigures are valued to their last page`() = runBlocking {
        fun rows(path: String, first: String, second: String) =
            if ("cursor=two" in path) """[$second],"next_cursor":null""" else """[$first],"next_cursor":"two""""
        paths.priority = { _, path ->
            when {
                "/finance/parts-valuation" in path ->
                    rows(path, """{"part_number":"3001","color_id":5}""", """{"part_number":"3002","color_id":5}""").let { """"parts":$it""" }
                "/finance/minifigs-valuation" in path ->
                    rows(path, """{"fig_number":"fig-1"}""", """{"fig_number":"fig-2"}""").let { """"figs":$it""" }
                "/finance/valuation" in path ->
                    rows(path, """{"set_number":"75192-1"}""", """{"set_number":"10305-1"}""").let { """"sets":$it""" }
                else -> null
            }?.let { 200 to """{"success":true,"currency":"CHF",$it}""" }
        }
        assertEquals(Outcome.Success(Unit), repo.refreshValuation())
        assertEquals(Outcome.Success(Unit), repo.refreshPartsValuation())
        assertEquals(Outcome.Success(Unit), repo.refreshFiguresValuation())
        assertEquals(listOf("75192-1", "10305-1"), repo.observeValuation().first().single?.sets?.map { it.setNumber })
        assertEquals(listOf("3001", "3002"), repo.observePartsValuation().first().single?.parts?.map { it.partNumber })
        assertEquals(listOf("fig-1", "fig-2"), repo.observeFiguresValuation().first().single?.figs?.map { it.figNumber })
    }

    @Test
    fun `a page that fails leaves the stored list whole`() = runBlocking {
        assertEquals(Outcome.Success(Unit), repo.refreshProfit())
        paths.priority = { _, path ->
            when {
                "cursor=two" in path -> 500 to """{"success":false}"""
                "/finance/pnl" in path -> 200 to """{"success":true,"currency":"CHF","sets":[],"next_cursor":"two"}"""
                else -> null
            }
        }
        assertTrue(repo.refreshProfit() is Outcome.Failure)
        assertEquals("75192-1", repo.observeProfit().first().single?.sets?.single()?.setNumber)
    }

    @Test
    fun `each period of the overview is stored for itself`() = runBlocking {
        repo.refreshOverview(ChartPeriod.WEEK)
        paths.responses["/api/v2/finance/overview"] = overview(900.0)
        repo.refreshOverview(ChartPeriod.MONTH)
        assertEquals(Money.from(812.5), repo.observeOverview(ChartPeriod.WEEK).first().single?.cards?.marketValue)
        assertEquals(Money.from(900.0), repo.observeOverview(ChartPeriod.MONTH).first().single?.cards?.marketValue)
        assertNull("a period never fetched has no row", repo.observeOverview(ChartPeriod.YEAR).first().single)
    }

    @Test
    fun `a stored overview stays through a server error, with its time`() = runBlocking {
        assertEquals(Outcome.Success(Unit), repo.refreshOverview(ChartPeriod.MAX))
        paths.codes["/api/v2/finance/overview"] = 500
        assertTrue(repo.refreshOverview(ChartPeriod.MAX) is Outcome.Failure)
        val stored = repo.observeOverview(ChartPeriod.MAX).first().single
        assertEquals(Money.from(812.5), stored?.cards?.marketValue)
        assertEquals(Instant.parse("2026-11-28T10:00:00Z"), stored?.asOf)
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
