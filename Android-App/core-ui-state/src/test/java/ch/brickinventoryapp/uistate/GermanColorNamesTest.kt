package ch.brickinventoryapp.uistate

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Color names in German as in the web app: „Trans-Clear“ was called
 * „Trans-Clear“ in the app, „Trans-Klar“ in the web app.
 *
 * Counter-checks:
 *   A  in uebersetze() the prefixes not attached → red “compound
 *      colors …” (Dunkel Bläulich Grau)
 */
class GermanColorNamesTest {

    @Test
    fun `compound colors are written together as in German`() {
        assertEquals("Dunkelbläulichgrau", GermanColorNames.translate("Dark Bluish Gray"))
        assertEquals("Trans-Klar", GermanColorNames.translate("Trans-Clear"))
        assertEquals("Rot", GermanColorNames.translate("Red"))
        assertEquals("Perlgold", GermanColorNames.translate("Pearl Gold"))
        assertEquals("Trans-Neongrün", GermanColorNames.translate("Trans-Neon Green"))
    }

    @Test
    fun `unknown words stay`() {
        assertEquals("Vintage Blau", GermanColorNames.translate("Vintage Blue"))
        assertEquals("", GermanColorNames.translate(""))
    }
}
