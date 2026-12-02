package ch.brickinventoryapp.contract

import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.decodeCompleted
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Since 02.12.2026 the server sends a part's colour in the trash apart from its name
 * (`color_name`, so the web can translate it). The app's row keeps showing both.
 *
 * Counter-check:
 *   A  in TrashEntry.asView() `label = label` again → red “a part keeps its colour” (only
 *      „Brick 2 x 4“)
 */
class TrashLabelTest {

    private fun entry(fields: String) = decodeCompleted(
        Trash.serializer(),
        """{"success":true,"entries":[{"id":1,"type":"teil","number":"3001","count":250,"user_id":1,
            "deleted_at":"2026-12-01T10:00:00Z","purge_at":"2026-12-31T10:00:00Z",$fields}]}""",
    ).entries.single().asView()

    @Test
    fun `a part keeps its colour`() {
        assertEquals("Brick 2 x 4 · Black", entry(""""label":"Brick 2 x 4","color_id":0,"color_name":"Black"""").label)
    }

    @Test
    fun `a set has no colour and no label stays empty`() {
        assertEquals("Colosseum", entry(""""label":"Colosseum","color_id":null,"color_name":null""").label)
        assertNull(entry(""""label":null,"color_id":null,"color_name":null""").label)
    }
}
