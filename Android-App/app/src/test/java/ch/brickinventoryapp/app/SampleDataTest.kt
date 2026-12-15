package ch.brickinventoryapp.app

import ch.brickinventoryapp.app.testing.Examples
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.util.calendarDay
import ch.brickinventoryapp.uiinventory.finances.setRows
import ch.brickinventoryapp.uiinventory.ui.axisAmount
import ch.brickinventoryapp.uiinventory.ui.tickDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.Locale

/**
 * Sample data for screenshots and UI tests: a PathServer in ticks with
 * real responses and the ViewModels of the main screens against it. This test
 * checks on the JVM that every list really arrives — a screenshot of an
 * empty list showed nothing.
 *
 * Counter-check: in [Examples.RESPONSES] the path
 * "/api/v2/wanted" mistyped → red “every main screen gets content“.
 * Counter-checks: in the detail price avg_price 799 instead of 812.5 →
 * red “the samples are consistent“; „chart“ removed from the value development →
 * red as well (the server's Swiss axis texts stayed).
 * Counter-checks: for the figures again "name" instead of
 * "fig_name" → red “parts and figures carry real names“; the path
 * /api/v2/minifigs/stats removed → red as well (no key figures).
 * Counter-checks: for the Falcon every "wert_gesamt" removed → red
 * “every finance row carries …” (value=null); in the FinanceViewModel the points again
 * translated with Locale.getDefault() when loading → red “the finance axis is formatted
 * only when drawing” ([10/27, , 10/29]) and “the samples are consistent“.
 * Counter-check: for the parts again "quantity" instead of
 * "total_quantity" → red “the parts tiles add up to the total“ (82 against 0).
 * Counter-check: for part 3039 "image_local" removed → red
 * “every tile has a sample image“ ([(3039, null)]).
 * Counter-check: the tree house removed from
 * /finance/valuation → red “every finance row carries …” (2 instead of 3 rows).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class SampleDataTest {

    private lateinit var world: Examples.World

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        world = Examples.World()
    }

    @After
    fun tearDown() {
        world.close()
        Dispatchers.resetMain()
    }

    /** In ticks everything is already loaded when the call returns. */
    private fun whenReady(was: String, condition: () -> Boolean) = assertTrue(was, condition())

    @Test
    fun `every main screen gets content`() {
        val gallery = world.gallery().also { it.loadSets() }
        val parts = world.parts().also { it.loadParts() }
        val figures = world.figures().also { it.loadMinifigs() }
        val finances = world.finances().also { it.loadValuation() }
        val wantedList = world.wantedList().also { it.loadWanted() }
        val detail = world.setDetail()
        whenReady("gallery") { gallery.galleryState.value.sets.size == 3 }
        whenReady("parts") { parts.partsState.value.parts.isNotEmpty() }
        whenReady("figures") { figures.minifigsState.value.minifigs.isNotEmpty() }
        whenReady("finances") { finances.financeState.value.valuation != null }
        whenReady("watchlist") { wantedList.wantedState.value.wantedItem.isNotEmpty() }
        whenReady("detail") { detail.setDetailState.value.setDetail != null }
        assertEquals("Millennium Falcon", detail.setDetailState.value.setDetail?.name)
        assertTrue(finances.financeState.value.valuation!!.sets.isNotEmpty())
    }

    /** The photos of parts and figures show names and key figures, not „Name unbekannt“. */
    @Test
    fun `parts and figures carry real names`() {
        val parts = world.parts().also { it.loadParts() }
        val figures = world.figures().also { it.loadMinifigs() }
        whenReady("parts and figures") {
            parts.partsState.value.parts.isNotEmpty() && figures.minifigsState.value.let {
                it.minifigs.isNotEmpty() && it.minifigStats.types > 0
            }
        }
        val z = parts.partsState.value
        val f = figures.minifigsState.value
        assertTrue(z.parts.toString(), z.parts.all { !it.partName.isNullOrBlank() })
        assertTrue(f.minifigs.toString(), f.minifigs.all { !it.figName.isNullOrBlank() })
        assertTrue("a name is long enough to be shortened", f.minifigs.any { (it.figName?.length ?: 0) > 30 })
    }

    /**
     * The same numbers on every screen: a photo on which the Falcon costs differently
     * in the gallery than in the detail would look like an error of the app.
     */
    @Test
    fun `the samples are consistent`() {
        val finances = world.finances().also {
            it.loadValuation()
            it.loadOverview("week")
        }
        val detail = world.setDetail()
        whenReady("finances") { finances.financeState.value.let { it.valuation != null && it.overview != null } }
        whenReady("detail") { detail.setDetailState.value.let { it.setPrice != null && it.acquisitions.isNotEmpty() } }
        val falcon = finances.financeState.value.valuation!!.sets.first { it.setNumber == Examples.SET }
        assertEquals(falcon.avgPrice, detail.setDetailState.value.setPrice?.avgPrice)
        assertEquals(listOf(CurrencyCode.CHF), listOf(world.t.session.state.value.currency))
        assertTrue("every purchase has an amount", detail.setDetailState.value.acquisitions.all { it.effectivePrice != null })
        // The chart ends at the cards' market value, and the rows' values add up to it.
        val o = finances.financeState.value.overview!!
        assertEquals(o.cards.marketValue, o.chart.points.last().value)
        assertEquals(
            o.cards.marketValue.asBigDecimal(),
            falcon.valueTotal!!.asBigDecimal() +
                finances.financeState.value.valuation!!.sets.first { it.setNumber == "10294-1" }.valueTotal!!.asBigDecimal()
        )
    }

    /**
     * The state holds the ticks raw (ISO days, amounts); formatting happens when drawing. If text in
     * the language of loading already stood there, a language switch would keep showing the old form.
     */
    @Test
    fun `the finance axis is formatted only when drawing`() {
        val finances = world.finances().also {
            it.loadValuation()
            it.loadOverview("week")
        }
        whenReady("overview") { finances.financeState.value.overview != null }
        val c = finances.financeState.value.overview!!.chart
        assertEquals(listOf("2026-10-27", "2026-10-28", "2026-10-29"), c.xTicks.map { it.date.calendarDay().toString() })
        assertEquals(listOf("27.10.", "28.10.", "29.10."), c.xTicks.map { tickDate(it.date, it.monthly, Locale.forLanguageTag("de-CH")) })
        assertEquals(listOf("27 Oct", "28 Oct", "29 Oct"), c.xTicks.map { tickDate(it.date, it.monthly, Locale.forLanguageTag("en-GB")) })
        val label = axisAmount(c.yTicks.last().value, CurrencyCode.CHF, Locale.forLanguageTag("de-CH")).replace('\u00A0', ' ')
        assertTrue(label, label == "CHF 1’800" || label == "CHF 1'800")
    }

    /**
     * The finance photo shows the normal case: every set row with market value, purchase price,
     * condition and P&L, and the rows together add up to the header tile.
     */
    @Test
    fun `every finance row carries price, purchase price, condition and P&L`() {
        val finances = world.finances().also { it.loadValuation() }
        whenReady("finances") { finances.financeState.value.let { it.valuation != null && it.overview != null } }
        val z = finances.financeState.value
        val rows = setRows(z.valuation!!.sets).map { it.second }
        // Two valued rows and the tree house without market price — the case of the basis row.
        assertEquals(3, rows.size)
        val valued = rows.filter { (it.value?.tenThousandths ?: 0) > 0 }
        assertEquals(2, valued.size)
        assertTrue(valued.toString(), valued.all { it.purchasePrice != null && it.condition != null && it.pnlPercent != null })
        assertTrue("without market price, with purchase price", rows.single { (it.value?.tenThousandths ?: 0) == 0L }.purchasePrice != null)
        val header = z.overview!!.cards.marketValue.asBigDecimal()
        assertEquals(0, header.compareTo(valued.sumOf { it.value!!.asBigDecimal() }))
    }
}
