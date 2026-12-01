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
 *   B  "tan" removed from the vocabulary → red “the same vocabulary …”
 */
class ColorGermanTest {

    @Test
    fun `compound colors are written together as in German`() {
        assertEquals("Dunkelbläulichgrau", ColorGerman.translate("Dark Bluish Gray"))
        assertEquals("Trans-Klar", ColorGerman.translate("Trans-Clear"))
        assertEquals("Rot", ColorGerman.translate("Red"))
        assertEquals("Perlgold", ColorGerman.translate("Pearl Gold"))
        assertEquals("Trans-Neongrün", ColorGerman.translate("Trans-Neon Green"))
    }

    @Test
    fun `unknown words stay`() {
        assertEquals("Vintage Blau", ColorGerman.translate("Vintage Blue"))
        assertEquals("", ColorGerman.translate(""))
    }

}
