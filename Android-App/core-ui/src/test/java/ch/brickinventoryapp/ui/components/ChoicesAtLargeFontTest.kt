package ch.brickinventoryapp.ui.components

import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.Density
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Choices keep their shape at large font: segments stack instead of breaking words, a view switch in a low window
 * becomes one row of chips, and each still reports the tapped value and marks it. The sort menu reports only a
 * different order and closes after a choice.
 *
 * Counter-checks:
 *   A  SegmentChoice ignoring the font scale (always the row) → red „at large font the segments stack …“
 *   B  ViewToggle without the low-window branch → red „a view switch in a low window at large font is one row …“
 *   C  SortMenu reporting the order already chosen → red „the sort menu reports only a different order …“
 */
@RunWith(RobolectricTestRunner::class)
class ChoicesAtLargeFontTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val options = listOf(1 to "Neu", 2 to "Gebraucht", 3 to "Beides")
    private val reported = mutableListOf<Int>()

    private fun show(fontScale: Float, content: @Composable (chosen: Int, onChoice: (Int) -> Unit) -> Unit) {
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale)) {
                BrickInventoryManagerTheme {
                    var chosen by remember { mutableStateOf(1) }
                    content(chosen) {
                        reported += it
                        chosen = it
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun radios() = compose.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.RadioButton))
        .fetchSemanticsNodes()

    @Test
    @Config(qualifiers = "de-rCH-w411dp-h891dp-port")
    fun `at large font the segments stack, full width, and report the tap`() {
        show(2f) { chosen, onChoice -> SegmentChoice(options, chosen, onChoice) }
        val segments = radios()
        assertEquals(3, segments.size)
        assertTrue("stacked: ${segments.map { it.positionInRoot }}", segments.map { it.positionInRoot.x }.distinct().size == 1)
        assertTrue("stacked: ${segments.map { it.positionInRoot }}", segments.map { it.positionInRoot.y }.distinct().size == 3)
        compose.onNode(hasText("Gebraucht")).performClick()
        compose.waitForIdle()
        assertEquals(listOf(2), reported)
        compose.onNode(hasText("Gebraucht")).assertIsSelected()
    }

    @Test
    @Config(qualifiers = "de-rCH-w891dp-h411dp-land")
    fun `a view switch in a low window at large font is one row of chips`() {
        show(2f) { chosen, onChoice -> ViewToggle(options, chosen, onChoice) }
        val chips = radios()
        assertEquals(3, chips.size)
        assertTrue("side by side: ${chips.map { it.positionInRoot }}", chips.map { it.positionInRoot.y }.distinct().size == 1)
        compose.onNode(hasText("Beides")).performClick()
        compose.waitForIdle()
        assertEquals(listOf(3), reported)
        compose.onNode(hasText("Beides")).assertIsSelected()
    }

    @Test
    @Config(qualifiers = "de-rCH-w411dp-h891dp-port")
    fun `a view switch in a tall window at large font stacks`() {
        show(2f) { chosen, onChoice -> ViewToggle(options, chosen, onChoice) }
        assertEquals("stacked", 1, radios().map { it.positionInRoot.x }.distinct().size)
    }

    @Test
    @Config(qualifiers = "de-rCH-w411dp-h891dp-port")
    fun `the sort menu reports only a different order and closes`() {
        show(1f) { chosen, onChoice -> SortMenu(options, chosen, onChoice, default = 1) }
        val button = hasContentDescription(compose.activity.getString(R.string.sort_menu_cd, "Neu"))
        compose.onNode(button).performClick()
        compose.onNode(hasText("Neu")).performClick()
        compose.waitForIdle()
        assertEquals("the same order is no change", emptyList<Int>(), reported)
        compose.onNode(hasText("Gebraucht")).assertDoesNotExist()

        compose.onNode(button).performClick()
        compose.onNode(hasText("Gebraucht")).performClick()
        compose.waitForIdle()
        assertEquals(listOf(2), reported)
        compose.onNode(hasText("Beides")).assertDoesNotExist()
    }
}
