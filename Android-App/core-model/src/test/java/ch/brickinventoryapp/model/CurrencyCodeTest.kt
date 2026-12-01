package ch.brickinventoryapp.model

import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.WantedItemView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * One currency list for the whole app, CHF first, and CHF wherever the app has to assume a
 * currency before the server names one.
 *
 * Counter-checks (run locally, seen red):
 *   SELECTABLE without "DKK"            → red “every currency the server accepts …”
 *   DEFAULT = EUR                       → red “before the server names a currency …”
 */
class CurrencyCodeTest {

    @Test
    fun `every currency the server accepts is offered, CHF first`() {
        val codes = CurrencyCode.SELECTABLE.map { it.code }
        // The server's list (Web-App/src/settings/settings.ts, CURRENCIES).
        assertEquals(setOf("CHF", "EUR", "USD", "GBP", "SEK", "NOK", "AUD", "CAD", "DKK"), codes.toSet())
        assertEquals("CHF", codes.first())
        assertEquals("no code twice", codes.size, codes.toSet().size)
    }

    @Test
    fun `before the server names a currency, amounts are in CHF`() {
        assertEquals(CurrencyCode.CHF, CurrencyCode.DEFAULT)
        assertEquals(CurrencyCode.CHF, WantedItemView(setNumber = "75192-1").currency)
        assertTrue(CurrencyCode.DEFAULT in CurrencyCode.SELECTABLE)
    }
}
