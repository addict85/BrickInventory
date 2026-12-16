package ch.brickinventoryapp.ui

import ch.brickinventoryapp.ui.util.appNumberLocale
import ch.brickinventoryapp.ui.util.fmtPercent
import ch.brickinventoryapp.ui.util.fmtShare
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.text.NumberFormat
import java.util.Locale

/**
 * Percentages come from fmtPercent(): one decimal place, sign when ≠ 0,
 * symbol and spacing per the app language.
 *
 * Counter-checks:
 *   A  rounding removed before the sign → red „was auf null rundet, …“
 *      ("-0.0%")
 *   B  the plus left out → red „ein Gewinn trägt ein Plus …“
 *   C  getNumberInstance instead of getPercentInstance (number without symbol) → red
 *      „ein Gewinn …“ and „ein Verlust …“
 *   D  fmtShare() without RoundingMode.DOWN → red „a share reads as whole percent …“ (99.9 % as 100 %; seen red)
 *   E  percentSpacing() returning its input unchanged → red „French sets the percent sign apart …“
 *      („+16.1%“ in Switzerland, the JDK's wide space in France)
 *   F  percentSpacing() for every language → red „French sets the percent sign apart …“ (Italian „+16.1 %“)
 */
class PercentFormatTest {

    private val before = Locale.getDefault()

    @After
    fun tearDown() = Locale.setDefault(before)

    /** What the platform makes of a ratio for the app language. */
    private fun platform(share: Double) = NumberFormat.getPercentInstance(appNumberLocale())
        .apply {
            minimumFractionDigits = 1
            maximumFractionDigits = 1
        }.format(share)

    @Test
    fun `a profit carries a plus and one decimal place`() {
        for (language in listOf(Locale.GERMAN, Locale.ENGLISH)) {
            Locale.setDefault(language)
            assertEquals("+" + platform(0.123), fmtPercent(12.345))
            assertTrue(fmtPercent(12.345).contains("12") && fmtPercent(12.345).contains("%"))
        }
    }

    @Test
    fun `a loss carries the platform's minus`() {
        Locale.setDefault(Locale.ENGLISH)
        assertEquals(platform(-0.045), fmtPercent(-4.5))
        assertTrue(fmtPercent(-4.5).startsWith("-"))
    }

    @Test
    fun `what rounds to zero stands without sign`() {
        Locale.setDefault(Locale.ENGLISH)
        assertEquals(platform(0.0), fmtPercent(0.0))
        assertEquals(platform(0.0), fmtPercent(-0.04))
        assertEquals(platform(0.0), fmtPercent(0.04))
    }

    @Test
    fun `the language decides about the separator`() {
        Locale.setDefault(Locale.GERMAN)
        val de = fmtPercent(1234.5)
        Locale.setDefault(Locale.ENGLISH)
        val en = fmtPercent(1234.5)
        assertTrue("de-CH and en-GB separate thousands differently: $de / $en", de != en)
    }

    @Test
    fun `a share reads as whole percent of the app language and never 100 before the end`() {
        for (language in listOf(Locale.GERMAN, Locale.ENGLISH)) {
            Locale.setDefault(language)
            val whole = NumberFormat.getPercentInstance(appNumberLocale())
            assertEquals(whole.format(0.5), fmtShare(0.5))
            assertEquals(whole.format(0.99), fmtShare(0.999))
        }
    }

    @Test
    fun `French sets the percent sign apart with a narrow no-break space`() {
        Locale.setDefault(Locale.FRENCH)
        assertEquals("+16.1\u202F%", fmtPercent(16.1))
        assertEquals("-4.5\u202F%", fmtPercent(-4.5))
        assertEquals("50\u202F%", fmtShare(0.5))
        Locale.setDefault(Locale.FRANCE)
        assertEquals("+16,1\u202F%", fmtPercent(16.1))
        Locale.setDefault(Locale.ITALIAN)
        assertEquals("+16.1%", fmtPercent(16.1))
    }
}
