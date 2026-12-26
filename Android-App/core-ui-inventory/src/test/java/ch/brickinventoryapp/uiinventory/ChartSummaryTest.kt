package ch.brickinventoryapp.uiinventory

import ch.brickinventoryapp.model.domain.ChartChangeView
import ch.brickinventoryapp.model.domain.ChartPointView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.OverviewChartView
import ch.brickinventoryapp.model.util.parseInstant
import ch.brickinventoryapp.uiinventory.ui.chartSummary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The summary that PortfolioChart reads out as contentDescription: days, values and change as
 * the server's overview sent them.
 *
 * Counter-checks (measured red as patches):
 *   chart-summary-own-change     the change computed from start and end again → red
 *                                „the change is the server's“
 *   chart-summary-without-flag   enough_history ignored → red „without enough history there is no summary“
 */
class ChartSummaryTest {

    private fun day(iso: String) = parseInstant(iso)!!
    private fun m(v: Double) = Money.from(v)!!
    private fun chart(enough: Boolean = true, change: Double? = 12.5) = OverviewChartView(
        "max",
        monthly = false,
        enoughHistory = enough,
        points = listOf(ChartPointView(day("2026-10-01"), m(200.0), 0.0, 0.2), ChartPointView(day("2026-10-08"), m(250.0), 1.0, 0.8)),
        xTicks = emptyList(),
        yTicks = emptyList(),
        referenceLine = null,
        change = change?.let { ChartChangeView(it, day("2026-10-01"), m(200.0), m(250.0)) }
    )

    @Test
    fun `without enough history there is no summary`() {
        assertNull(chartSummary(chart(enough = false)))
    }

    @Test
    fun `days and values of the first and last point`() {
        val z = chartSummary(chart())!!
        assertEquals(day("2026-10-01"), z.from)
        assertEquals(day("2026-10-08"), z.until)
        assertEquals(200.0, z.begin, 1e-9)
        assertEquals(250.0, z.end, 1e-9)
    }

    @Test
    fun `the change is the server's`() {
        // 200 → 250 would be 25 %; the server says 12.5 and that is what the badge shows too.
        assertEquals(12.5, chartSummary(chart())!!.changePercent!!, 1e-9)
        assertNull(chartSummary(chart(change = null))!!.changePercent)
    }
}
