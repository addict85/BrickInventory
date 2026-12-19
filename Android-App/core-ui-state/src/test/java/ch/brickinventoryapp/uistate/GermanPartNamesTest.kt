package ch.brickinventoryapp.uistate

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Part names in German like the categories next to them: known words translated, measures and unknown
 * words stay, so „2 x 4“ never becomes anything else.
 *
 * Counter-checks:
 *   (a) translate() returns `en` unchanged → red “known part words read in German”
 *   (b) the word pattern `\p{L}+` widened to `\S+` → red “measures and unknown words stay” („45°“ and „x“ glued)
 */
class GermanPartNamesTest {

    @Test
    fun `known part words read in German`() {
        assertEquals("Stein 2 x 4", GermanPartNames.translate("Brick 2 x 4"))
        assertEquals("Fliese 1 x 2 mit Nut", GermanPartNames.translate("Tile 1 x 2 with Groove"))
        assertEquals("Stein 1 x 1 mit Noppen auf 2 Seiten", GermanPartNames.translate("Brick 1 x 1 with Studs on 2 Sides"))
    }

    @Test
    fun `measures and unknown words stay`() {
        assertEquals("Dachstein 45° 2 x 1", GermanPartNames.translate("Slope 45° 2 x 1"))
        assertEquals("Technic Achse 3", GermanPartNames.translate("Technic Axle 3"))
        assertEquals("Bionicle", GermanPartNames.translate("Bionicle"))
        // A word inside another is no word of its own: „Bracket“ does not contain „Bar“ translated.
        assertEquals("Winkel 1 x 2", GermanPartNames.translate("Bracket 1 x 2"))
    }
}
