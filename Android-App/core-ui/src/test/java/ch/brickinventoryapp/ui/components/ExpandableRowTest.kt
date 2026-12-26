package ch.brickinventoryapp.ui.components

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A row that folds a section is a button with „eingeklappt“ or „ausgeklappt“ and the matching action, no switch; and
 * a tile laid out as a list row gets a column wide enough for its amount.
 *
 * Counter-checks (patches under test-counterchecks/):
 *   A  expandable() with Role.Switch → red “a folding row says whether it is open …”
 *   B  RowColumns with 160 dp as before → red “a list row is never narrower …”
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ExpandableRowTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun `a folding row says whether it is open and offers the other`() {
        var open by mutableStateOf(false)
        compose.setContent {
            BrickInventoryManagerTheme { Box(Modifier.fillMaxWidth().height(48.dp).expandable(open) { open = it }) { Text("Details") } }
        }
        fun row() = compose.onNodeWithText("Details").fetchSemanticsNode().config
        assertEquals(Role.Button, row().getOrNull(SemanticsProperties.Role))
        assertEquals(compose.activity.getString(R.string.state_collapsed), row().getOrNull(SemanticsProperties.StateDescription))
        assertFalse(SemanticsActions.Collapse in row())

        compose.onNodeWithText("Details").performSemanticsAction(SemanticsActions.Expand)
        compose.waitForIdle()
        assertTrue(open)
        assertEquals(compose.activity.getString(R.string.state_expanded), row().getOrNull(SemanticsProperties.StateDescription))
        assertTrue(SemanticsActions.Collapse in row())
        compose.onNodeWithText("Details").performClick()
        assertFalse(open)
    }

    @Test
    fun `a list row is never narrower than its amount needs, more so at a large font`() {
        fun widths(availableDp: Int, font: Float) = with(RowColumns) { Density(1f, font).calculateCrossAxisCellSizes(availableDp, 8) }
        assertEquals("a phone in landscape", 2, widths(780, 1f).size)
        assertTrue(widths(780, 1f).all { it >= 280 })
        assertEquals("the same at 200 %", 1, widths(780, 2f).size)
        assertEquals("a phone upright", 1, widths(387, 1f).size)
    }
}
