package ch.brickinventoryapp.model

import ch.brickinventoryapp.model.util.mailLanguage
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The mail language the app asks the server for: its own where the server offers it, otherwise what every
 * server knows.
 *
 * Counter-checks (seen red, each alone):
 *   the `in offered` branch removed → red “a server that offers French …” (en instead of fr)
 *   the `de` branch removed → red “German stays German …” (en)
 */
class MailLanguageTest {

    private val current = listOf("de", "en", "fr", "it")

    @Test
    fun `a server that offers French and Italian gets them`() {
        assertEquals("fr", mailLanguage("fr", current))
        assertEquals("it", mailLanguage("it", current))
    }

    @Test
    fun `an older server gets English for every language it does not name`() {
        assertEquals("en", mailLanguage("fr", emptyList()))
        assertEquals("en", mailLanguage("it", emptyList()))
        assertEquals("en", mailLanguage("es", current))
    }

    @Test
    fun `German stays German, also on an older server`() {
        assertEquals("de", mailLanguage("de", emptyList()))
        assertEquals("de", mailLanguage("de", current))
    }
}
