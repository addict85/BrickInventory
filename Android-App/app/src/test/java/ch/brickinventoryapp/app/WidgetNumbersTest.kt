package ch.brickinventoryapp.app

import ch.brickinventoryapp.app.widget.WIDGET_HIDDEN
import ch.brickinventoryapp.app.widget.WidgetAge
import ch.brickinventoryapp.app.widget.WidgetNumbers
import ch.brickinventoryapp.app.widget.WithoutToken
import ch.brickinventoryapp.app.widget.profitText
import ch.brickinventoryapp.app.widget.widgetAge
import ch.brickinventoryapp.app.widget.widgetDisplay
import ch.brickinventoryapp.app.widget.widgetNumbers
import ch.brickinventoryapp.app.widget.widgetValues
import ch.brickinventoryapp.app.widget.withoutToken
import ch.brickinventoryapp.contract.FinanceOverviewResponse
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.decodeCompleted
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.json.BrickJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.Locale

/**
 * The numbers of the home screen widget from a real response of the server (the weekly
 * overview), and their storage as text.
 *
 * Counter-checks:
 *   A  today again from the chart's last two points → red “today is the server's day change”
 *      (10.5 instead of 12.25)
 *   B  patch widget-profit-loss-from-all: total from total_market_value − total_paid
 *      → red “value and P&L stand as in the finance card“ (110.00 instead of 250.50)
 *   C  in profitText() the plus sign removed → red “a profit carries a plus”
 *   D  widgetDisplay() always returns `stored` → red
 *      “signed out the widget shows no numbers“
 *   E  widgetValues() without the query of
 *      `show` → red “without permission the amounts are hidden“;
 *      patch widget-shows-amounts
 *   G  withoutToken() always LEEREN → red “without a token the worker clears only when signed out …”;
 *      patch widget-clears-on-lock
 *   H  widgetAge() never stale → red “numbers older than a day are dimmed …”;
 *      patch widget-never-stale
 *   I  widgetAge() always the time → red “numbers from an earlier day name the date …”;
 *      patch widget-stamp-time-only
 *   J  the date again with FormatStyle.SHORT → red “numbers from an earlier day …” („27.11.26“)
 */
class WidgetNumbersTest {

    /** The weekly overview: cards on the basis, one chart point per day, the last one today. */
    private fun overview(dayChange: String = """{"amount":12.25,"percent":0.99,"since":"2026-11-27"}""") =
        decodeCompleted(
            FinanceOverviewResponse.serializer(),
            """{"success":true,
        "currency":"CHF","cards":{"cost_basis":1000.0,"market_value":1250.5,"pnl_amount":250.5,"pnl_percent":25.05,
        "total_paid":1180.0,"total_market_value":1290.0,"cost_partial":true,"value_partial":true},
        "day_change":$dayChange,
        "chart":{"period":"week","resolution":"day","enough_history":true,"points":[{"date":"2026-11-26","value":1200.0},
        {"date":"2026-11-27","value":1240.0},{"date":"2026-11-28","value":1250.5}]}}"""
        ).asView()
    private val week = overview()

    @Test
    fun `signed out the widget shows no numbers`() {
        val z = widgetNumbers(week, now = 7)!!
        assertNull("the store still holds numbers, they are not shown", widgetDisplay(z, loggedIn = false))
        assertEquals(z, widgetDisplay(z, loggedIn = true))
    }

    @Test
    fun `without a token the worker clears only when signed out, with a locked device it waits`() {
        assertEquals(WithoutToken.CLEAR, withoutToken(deviceLocked = false))
        assertEquals(WithoutToken.LATER, withoutToken(deviceLocked = true))
    }

    @Test
    fun `value and P&L stand as in the finance card`() {
        val z = widgetNumbers(week, now = 7)!!
        assertEquals(1250.5, z.value!!, 1e-9)
        assertEquals(250.5, z.total!!, 1e-9)
        assertEquals(25.05, z.totalPercent!!, 1e-9)
        assertEquals(CurrencyCode.CHF, z.currency)
        assertEquals(7L, z.state)
    }

    @Test
    fun `today is the server's day change`() {
        val z = widgetNumbers(week, now = 0)!!
        assertEquals(12.25, z.today!!, 1e-9)
        assertEquals(0.99, z.todayPercent!!, 1e-9)
    }

    @Test
    fun `without responses there is nothing to show, without history no today`() {
        assertNull(widgetNumbers(null, 0))
        val z = widgetNumbers(overview(dayChange = "null"), 0)!!
        assertNull(z.today)
        assertEquals("—", profitText(z.today, z.todayPercent, z.currency))
    }

    @Test
    fun `a profit carries a plus, a loss its minus`() {
        assertTrue(profitText(250.5, 25.05, CurrencyCode("CHF")).startsWith("+"))
        assertTrue(profitText(250.5, 25.05, CurrencyCode("CHF")).contains("%"))
        val loss = profitText(-3.0, null, CurrencyCode("CHF"))
        assertTrue(loss, loss.contains("3.00") || loss.contains("3,00"))
        assertTrue(!profitText(-3.0, null, CurrencyCode("CHF")).startsWith("+"))
    }

    @Test
    fun `without permission the amounts are hidden`() {
        val z = widgetNumbers(week, now = 7)!!
        val obscured = widgetValues(z, show = false)
        assertEquals(Triple(WIDGET_HIDDEN, WIDGET_HIDDEN, WIDGET_HIDDEN), obscured)
        val open = widgetValues(z, show = true)
        assertTrue("with permission the value is shown", open.first.contains("1") && open.first != WIDGET_HIDDEN)
        assertTrue(open.third.startsWith("+"))
    }

    @Test
    fun `the store reads back what it wrote`() {
        val z = widgetNumbers(week, 42)!!
        val text = BrickJson.encodeToString(WidgetNumbers.serializer(), z)
        assertEquals(z, decodeCompleted(WidgetNumbers.serializer(), text))
    }

    private val zurich = ZoneId.of("Europe/Zurich")
    private val swiss = Locale.forLanguageTag("de-CH")
    private fun at(day: Int, hour: Int, minute: Int = 0) =
        ZonedDateTime.of(2026, 11, day, hour, minute, 0, 0, zurich).toInstant().toEpochMilli()

    @Test
    fun `numbers from today name the time and are not dimmed`() {
        assertEquals(WidgetAge("14:05", stale = false), widgetAge(at(28, 14, 5), now = at(28, 16), zurich, swiss))
    }

    @Test
    fun `numbers from an earlier day name the date, a time alone would read as today`() {
        val lastNight = widgetAge(at(27, 23), now = at(28, 9), zurich, swiss)
        assertTrue("date instead of time: ${lastNight.stamp}", lastNight.stamp!!.startsWith("27.11."))
        // The full year, as everywhere else in the app and the web page: never „27.11.26“.
        assertTrue("two-digit year: ${lastNight.stamp}", Regex("""^27\.11\.\d{4}$""").matches(lastNight.stamp))
        assertEquals("ten hours old is not yet stale", false, lastNight.stale)
    }

    @Test
    fun `numbers older than a day are dimmed, without a fetch time too`() {
        assertEquals(true, widgetAge(at(27, 9), now = at(28, 9, 1), zurich, swiss).stale)
        assertEquals(false, widgetAge(at(27, 9, 2), now = at(28, 9, 1), zurich, swiss).stale)
        assertEquals(WidgetAge(null, stale = true), widgetAge(0, now = at(28, 9), zurich, swiss))
    }
}
