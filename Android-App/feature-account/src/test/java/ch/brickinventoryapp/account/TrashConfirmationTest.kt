package ch.brickinventoryapp.account

import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.ui.TrashUiState
import ch.brickinventoryapp.account.ui.screens.TrashCard
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.TrashItemView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uistate.Load
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.time.Instant

/**
 * Deleting for good and emptying the trash cannot be undone, so a tap only asks: the
 * action runs after the yes in the dialog, and a cancel sends nothing.
 *
 * Counter-checks (run locally):
 *   the delete icon calls onDelete directly instead of setting deleteAsks → red
 *     "deleting one entry asks first …" (called before the yes)
 *   the empty button calls onEmpty directly → red "emptying asks first …"
 *   onCancel of the empty dialog also calls onEmpty → red "a cancel sends nothing"
 *   (02.12.2026) entryName() without the colour → red "a part's colour shows in German"
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class TrashConfirmationTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val deleted = mutableListOf<Int>()
    private var emptied = 0

    private val entries = listOf(
        TrashItemView(5, ItemKind.SET, "75192-1", "Millennium Falcon", 1, Instant.parse("2026-12-20T10:00:00Z")),
        TrashItemView(7, ItemKind.PART, "3001", "Brick 2 x 4", 12, Instant.parse("2026-12-21T10:00:00Z")),
        TrashItemView(8, ItemKind.PART, "3023", "Plate 1 x 2", 4, Instant.parse("2026-12-21T10:00:00Z"), colorName = "Black"),
    )

    private fun show() {
        compose.setContent {
            BrickInventoryManagerTheme {
                Column {
                    TrashCard(
                        TrashUiState(fetch = Load.Data(Unit), entries = entries),
                        onRestore = {},
                        onDelete = { deleted += it },
                        onEmpty = { emptied++ }
                    )
                }
            }
        }
        compose.waitForIdle()
    }

    private fun tap(text: Int, inDialog: Boolean = false) {
        val where = if (inDialog) hasAnyAncestor(isDialog()) else !hasAnyAncestor(isDialog())
        compose.onNode(hasText(ctx.getString(text)) and hasClickAction() and where).performClick()
        compose.waitForIdle()
    }

    @Test
    fun `a part's colour shows in German`() {
        show()
        compose.onNodeWithText("3023 · Plate 1 x 2 · Schwarz").fetchSemanticsNode()
    }

    @Test
    fun `deleting one entry asks first and then deletes exactly that entry`() {
        show()
        val what = "3001 · Brick 2 x 4 · " + ctx.getString(R.string.trash_quantity, 12)
        compose.onNodeWithContentDescription(ctx.getString(R.string.trash_delete_final_was, what)).performClick()
        compose.waitForIdle()
        assertEquals("called before the yes", emptyList<Int>(), deleted)
        compose.onNodeWithText(ctx.getString(R.string.trash_delete_final_question)).fetchSemanticsNode()
        tap(R.string.trash_delete_final, inDialog = true)
        assertEquals(listOf(7), deleted)
    }

    @Test
    fun `emptying asks first and then empties once`() {
        show()
        tap(R.string.trash_clear)
        assertEquals("emptied before the yes", 0, emptied)
        compose.onNodeWithText(ctx.getString(R.string.trash_clear_question)).fetchSemanticsNode()
        tap(R.string.trash_clear, inDialog = true)
        assertEquals(1, emptied)
    }

    @Test
    fun `a cancel sends nothing`() {
        show()
        tap(R.string.trash_clear)
        tap(R.string.common_cancel, inDialog = true)
        assertEquals(0, emptied)
        assertEquals(emptyList<Int>(), deleted)
    }
}
