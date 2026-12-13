package ch.brickinventoryapp.uistate

import ch.brickinventoryapp.model.domain.ColorView
import ch.brickinventoryapp.model.domain.WITHOUT_COLOR
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The name a part's colour shows: „no colour“ in the app's language rather than Rebrickable's
 * „[No Color/Any Color]“ or „Farbe 9999“, then the list's name, then the saved one; a blank saved
 * name counts as none, so the display falls back to the number.
 *
 * Counter-checks (each alone, seen red):
 *   colorName without the WITHOUT_COLOR branch → red “no colour is named in the app's language”
 *   `currentName` without takeIf { isNotBlank() } → red “a blank saved name counts as none”
 *   withoutNoColor filtering by name instead of id → red “the list drops only the no-colour entry”
 */
class ColorNamesTest {

    private val colors = listOf(
        ColorView(WITHOUT_COLOR, "[No Color/Any Color]", null),
        ColorView(11, "Black", "05131D"),
        ColorView(72, "Dark Bluish Gray", "6C6E68"),
    )

    @Test
    fun `no colour is named in the app's language, never by its number`() {
        assertEquals("keine Farbe", colorName(colors, WITHOUT_COLOR, "Farbe 9999", "keine Farbe"))
    }

    @Test
    fun `the list's name wins over the saved one, the saved one stands in for an unknown id`() {
        assertEquals("Dark Bluish Gray", colorName(colors, 72, "Old Gray", "keine Farbe"))
        assertEquals("Old Gray", colorName(colors, 1000, "Old Gray", "keine Farbe"))
    }

    @Test
    fun `a blank saved name counts as none`() {
        assertNull(colorName(colors, 1000, "  ", "keine Farbe"))
    }

    @Test
    fun `the list drops only the no-colour entry`() {
        val named = colors + ColorView(9998, "[No Color/Any Color]", null)
        assertEquals(listOf(11, 72, 9998), withoutNoColor(named).map { it.id })
    }
}
