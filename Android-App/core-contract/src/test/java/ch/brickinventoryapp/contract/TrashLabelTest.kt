package ch.brickinventoryapp.contract

import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.decodeCompleted
import ch.brickinventoryapp.model.domain.ItemKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Since 02.12.2026 the server sends a part's colour in the trash apart from its name
 * (`color_name`, English, empty without a colour); the view carries it for the screen to translate.
 *
 * Counter-check:
 *   A  in TrashEntry.asView() `colorName = colorName` (the empty string kept) → red
 *      “a set has no colour” ("" instead of null)
 *   B  TRASH_KINDS without "part" and "minifig" → red „both spellings of a kind …“ (null kind)
 *   C  TRASH_KINDS without "teil" and "figur" → red, the same test
 */
class TrashLabelTest {

    private fun entry(fields: String, type: String = "teil") = decodeCompleted(
        Trash.serializer(),
        """{"success":true,"entries":[{"id":1,"type":"$type","number":"3001","count":250,"user_id":1,
            "deleted_at":"2026-12-01T10:00:00Z","purge_at":"2026-12-31T10:00:00Z",$fields}]}""",
    ).entries.single().asView()

    @Test
    fun `a part's colour comes apart from its name`() {
        val v = entry(""""label":"Brick 2 x 4","color_id":0,"color_name":"Black"""")
        assertEquals("Brick 2 x 4" to "Black", v.label to v.colorName)
    }

    @Test
    fun `a set has no colour`() {
        assertNull(entry(""""label":"Colosseum","color_id":null,"color_name":""""").colorName)
    }

    @Test
    fun `both spellings of a kind give the same kind`() {
        val label = """"label":"x","color_id":null,"color_name":"""""
        for ((type, kind) in listOf("part" to ItemKind.PART, "teil" to ItemKind.PART, "minifig" to ItemKind.FIG, "figur" to ItemKind.FIG)) {
            assertEquals(type, kind, entry(label, type).kind)
        }
    }
}
