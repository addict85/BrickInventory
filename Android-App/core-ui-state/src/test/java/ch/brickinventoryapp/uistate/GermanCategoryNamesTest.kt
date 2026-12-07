package ch.brickinventoryapp.uistate

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Part categories in German like the colors next to them: words translated, commas and
 * hyphens stay, unknown words stand there in English.
 *
 * Counter-check: in uebersetze() the dictionary not
 * asked (`val de = word`) → red “known categories …” („Bricks“ instead of „Steine“).
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   category-english  part categories left untranslated → red “known categories read in German”
 */
class GermanCategoryNamesTest {

    @Test
    fun `known categories read in German`() {
        assertEquals("Steine", GermanCategoryNames.translate("Bricks"))
        assertEquals("Steine schräg", GermanCategoryNames.translate("Bricks Sloped"))
        assertEquals("Stangen, Leitern und Zäune", GermanCategoryNames.translate("Bars, Ladders and Fences"))
        assertEquals("Fahrzeuge - Land", GermanCategoryNames.translate("Transportation - Land"))
        assertEquals("Minifigur Oberkörper", GermanCategoryNames.translate("Minifig Upper Body"))
    }

    @Test
    fun `unknown words stay`() {
        assertEquals("Bionicle", GermanCategoryNames.translate("Bionicle"))
        assertEquals("Zahnräder Zubehör", GermanCategoryNames.translate("Gears Accessories"))
    }
}
