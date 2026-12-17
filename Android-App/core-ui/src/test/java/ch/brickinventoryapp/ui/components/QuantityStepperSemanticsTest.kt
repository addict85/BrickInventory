package ch.brickinventoryapp.ui.components

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * TalkBack reaches the quantity as one stop: „Anzahl, 2“ in one node, both steps as actions, and the new
 * value is announced (live region). The value is read once, inside that node, not as a second one.
 *
 * Counter-checks (to be seen red in the next run):
 *   the row without `semantics(mergeDescendants = true)` → red “one node carries label and value”
 *   customActions removed → red “both steps are actions”
 *   liveRegion removed → red “the value is announced”
 *   the value Text with clearAndSetSemantics {} → red “one node carries label and value”
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "de-rCH")
class QuantityStepperSemanticsTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun stepper(value: String): SemanticsNode =
        compose.onNode(
            hasText(compose.activity.getString(R.string.common_quantity)) and hasText(value) and
                SemanticsMatcher.keyIsDefined(SemanticsProperties.LiveRegion)
        ).fetchSemanticsNode("one node carries label and value")

    @Test
    fun `the stepper is one stop with value, actions and announcement`() {
        compose.setContent {
            BrickInventoryManagerTheme {
                var quantity by remember { mutableIntStateOf(2) }
                QuantityStepper(quantity, onFewer = { quantity-- }, onMore = { quantity++ })
            }
        }
        compose.waitForIdle()
        val node = stepper("2")
        assertEquals("the value is announced", LiveRegionMode.Polite, node.config.getOrNull(SemanticsProperties.LiveRegion))
        val actions = node.config.getOrNull(androidx.compose.ui.semantics.SemanticsActions.CustomActions).orEmpty()
        val more = compose.activity.getString(R.string.cd_qty_increase)
        val fewer = compose.activity.getString(R.string.cd_qty_decrease)
        assertEquals("both steps are actions", listOf(more, fewer), actions.map { it.label })
        compose.runOnUiThread { actions.first { it.label == more }.action() }
        compose.waitForIdle()
        stepper("3")
        assertEquals(
            "the value is not a node of its own",
            1,
            compose.onAllNodes(hasText("3")).fetchSemanticsNodes().size
        )
    }
}
