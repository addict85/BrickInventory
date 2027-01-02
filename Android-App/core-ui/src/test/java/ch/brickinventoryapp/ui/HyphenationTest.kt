package ch.brickinventoryapp.ui

import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * With large text a long German word does not fit its line any more; then it breaks at a syllable, in every design.
 *
 * Counter-check: `hyphens = Hyphens.Auto` removed from readable() in ThemeTypography → red “a word wider than its
 * line …” („Wertentwicklu“ / „ng“).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class HyphenationTest {

    @get:Rule
    val compose = createComposeRule()

    private fun lines(design: Design, text: String, width: Int): List<String> {
        compose.setContent {
            BrickInventoryManagerTheme(theme = design) {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale = 2f)) {
                    Text(text, Modifier.width(width.dp), style = MaterialTheme.typography.titleMedium)
                }
            }
        }
        val found = mutableListOf<TextLayoutResult>()
        compose.onNodeWithText(text).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action?.invoke(found)
        val layout = found.single()
        return (0 until layout.lineCount).map { text.substring(layout.getLineStart(it), layout.getLineEnd(it, visibleEnd = true)) }
    }

    @Test
    fun `a word wider than its line breaks at a syllable`() {
        val word = "Wertentwicklung"
        val parts = lines(Design.CLASSIC, word, width = 190)
        assertTrue("the word still fits, the test says nothing: $parts", parts.size > 1)
        val syllables = listOf("Wert", "ent", "wick", "lung")
        val ends = syllables.runningFold("") { a, b -> a + b }.toSet()
        assertTrue("broken inside a syllable: $parts", parts.runningFold("") { a, b -> a + b }.all { it in ends })
    }

    @Test
    fun `a word that fits the next line stays whole`() {
        assertEquals(listOf("Meine", "Sammlung"), lines(Design.STUD, "Meine Sammlung", width = 190).map { it.trim() })
    }
}
