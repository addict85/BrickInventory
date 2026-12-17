package ch.brickinventoryapp.model

import ch.brickinventoryapp.model.util.numberFormatLocale
import ch.brickinventoryapp.model.util.numbersLocale
import ch.brickinventoryapp.model.util.percentSpacing
import ch.brickinventoryapp.model.util.webGrouping
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.Locale

/**
 * Which locale formats numbers, as the web does: the device's country if it speaks the app language,
 * otherwise the Swiss form of de, fr and it, en-GB for the rest.
 *
 * Counter-checks (each alone; expected red on the named assertion, to be confirmed by the first run):
 *   numbersLocale ignoring the device's country → "the device's country form when it speaks the app language";
 *   SWISS_LANGUAGES without "it" → "Italian falls back to Switzerland";
 *   numberFormatLocale returning [locale] for CH → "every Swiss locale writes de-CH's numbers";
 *   percentSpacing for every language → "only French sets the percent sign apart".
 */
class NumbersLocaleTest {

    private fun tag(language: String, device: String) =
        numbersLocale(Locale.forLanguageTag(language), Locale.forLanguageTag(device)).toLanguageTag()

    @Test
    fun `the number locale follows the app language and the device's country`() {
        assertEquals("the device's country form when it speaks the app language", "de-DE", tag("de", "de-DE"))
        assertEquals("de-CH", tag("de", "en-US"))
        assertEquals("Italian falls back to Switzerland", "it-CH", tag("it", "de-CH"))
        assertEquals("fr-FR", tag("fr-FR", "de-CH"))
        assertEquals("en-US", tag("en", "en-US"))
        assertEquals("a language the app does not speak formats as English", "en-GB", tag("es", "es-ES"))
    }

    @Test
    fun `every Swiss locale writes de-CH's numbers`() {
        assertEquals(Locale.forLanguageTag("de-CH"), numberFormatLocale(Locale.forLanguageTag("fr-CH")))
        assertEquals(Locale.forLanguageTag("de-DE"), numberFormatLocale(Locale.forLanguageTag("de-DE")))
    }

    @Test
    fun `grouping and percent look as on the web`() {
        assertEquals("4'894.77", webGrouping("4\u2019894.77"))
        val french = Locale.forLanguageTag("fr")
        assertEquals("+16,1\u202F%", percentSpacing("+16,1 %", french))
        assertEquals("+16,1\u202F%", percentSpacing("+16,1\u00A0%", french))
        assertEquals("+16,1\u202F%", percentSpacing("+16,1%", french))
        assertEquals("only French sets the percent sign apart", "+16.1%", percentSpacing("+16.1%", Locale.GERMAN))
    }
}
