package ch.brickinventoryapp.model

import ch.brickinventoryapp.model.words.GermanPartNames
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Part names in German like the categories next to them: known words translated, measures and unknown
 * words stay, so „2 x 4“ never becomes anything else.
 *
 * Counter-checks:
 *   (a) translate() returns `en` unchanged → red “known part words read in German”
 *   (b) the word pattern `\p{L}+` widened to `\S+` → red “measures and unknown words stay” („45°“ and „x“ glued)
 *   (d) translate() with `word` instead of `wordOrPair` → red “an adjective before its noun …” („Solid Noppe“)
 *   C  searchedInEnglish() returning null always → red “a search in shown words …”
 */
class GermanPartNamesTest {

    @Test
    fun `known part words read in German`() {
        assertEquals("Stein 2 x 4", GermanPartNames.translate("Brick 2 x 4"))
        assertEquals("Fliese 1 x 2 mit Nut", GermanPartNames.translate("Tile 1 x 2 with Groove"))
        assertEquals("Stein 1 x 1 mit Noppen auf 2 Seiten", GermanPartNames.translate("Brick 1 x 1 with Studs on 2 Sides"))
    }

    @Test
    fun `an adjective before its noun becomes one German word, and a search finds it back`() {
        assertEquals("Platte rund 1 x 1 mit Vollnoppe", GermanPartNames.translate("Plate Round 1 x 1 with Solid Stud"))
        assertEquals("Stein 1 x 1 mit Hohlnoppen", GermanPartNames.translate("Brick 1 x 1 with Open Studs"))
        assertEquals("a longer word is not the pair", "Solid Studio", GermanPartNames.translate("Solid Studio"))
        assertEquals("with solid stud", GermanPartNames.searchedInEnglish("mit Vollnoppe"))
    }

    @Test
    fun `a search in shown words asks for the English ones too, an English one needs nothing`() {
        assertEquals("brick 2 x 4", GermanPartNames.searchedInEnglish("Stein 2 x 4"))
        assertEquals("tile 1 x 2 with groove", GermanPartNames.searchedInEnglish("FLIESE 1 x 2 mit nut"))
        assertEquals("of two words with the same translation, the first", "tyre", GermanPartNames.searchedInEnglish("Reifen"))
        assertNull(GermanPartNames.searchedInEnglish("Brick 2 x 4"))
        assertNull("half a word is none", GermanPartNames.searchedInEnglish("Stei"))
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
