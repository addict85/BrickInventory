package ch.brickinventoryapp.shared

import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.shared.ui.axisAmount
import ch.brickinventoryapp.shared.ui.tickDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

/**
 * The labels of the server's ticks in the app's language, in the web page's form: days like every
 * date in the app without the year, months with month and year, amounts whole.
 *
 * Counter-checks (patches under counter-checks/):
 *   chart-tick-month-as-day   tickDate() writes a month tick like a day → red „month ticks name month and year“
 *   chart-axis-with-cents     axisAmount() with two decimals → red „y-axis whole amounts …“
 */
class ChartAxesTest {

    @Test
    fun `English day before month like every date`() {
        assertEquals("3 Oct", tickDate("2026-10-03", monthly = false, Locale.forLanguageTag("en-GB")))
    }

    @Test
    fun `German with dots like every date`() {
        assertEquals("03.10.", tickDate("2026-10-03", monthly = false, Locale.forLanguageTag("de-CH")))
    }

    @Test
    fun `month ticks name month and year`() {
        assertEquals("Oct 2025", tickDate("2025-10-01", monthly = true, Locale.forLanguageTag("en-GB")))
        assertTrue(tickDate("2025-10-01", monthly = true, Locale.forLanguageTag("de-CH"))!!.matches(Regex("Okt\\.? 2025")))
    }

    @Test
    fun `a tick without a day has no label`() {
        assertNull(tickDate("Oktober", monthly = false, Locale.forLanguageTag("de-CH")))
    }

    @Test
    fun `y-axis whole amounts with the language's thousands separators`() {
        val chf = CurrencyCode("CHF")
        val en = listOf(1234.0, 2000.4).map { axisAmount(Money.from(it)!!, chf, Locale.forLanguageTag("en-GB")) }
        assertTrue(en.toString(), en[0].contains("1,234") && en[1].contains("2,000") && en.none { "." in it })
        assertEquals("CHF 1,234", en[0])
        val de = axisAmount(Money.from(1234.0)!!, chf, Locale.forLanguageTag("de-CH"))
        assertTrue(de, de.contains("1’234") || de.contains("1'234"))
    }
}
