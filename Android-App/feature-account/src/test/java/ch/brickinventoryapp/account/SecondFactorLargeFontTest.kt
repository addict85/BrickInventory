package ch.brickinventoryapp.account

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import ch.brickinventoryapp.account.ui.SecondFactorUiState
import ch.brickinventoryapp.account.ui.screens.SecondFactorCard
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.resources.R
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
 * The active second factor at 200 % font on a narrow phone: „Abschalten“ keeps its label on one
 * line, and both buttons stay on the screen. (The long „Wiederherstellungscodes“ wraps by itself.)
 *
 * Counter-check (patch second-factor-buttons-in-row): the FlowRow back to a Row →
 * red “at 200 percent the disable button keeps its label” („Abschalten“ squeezed onto several lines).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "de-rCH-w320dp-h640dp-port-xxhdpi")
class SecondFactorLargeFontTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun `at 200 percent the disable button keeps its label`() {
        compose.setContent {
            val density = LocalDensity.current
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                CompositionLocalProvider(
                    LocalDensity provides Density(density.density, fontScale = 2f),
                ) {
                    SecondFactorCard(
                        SecondFactorUiState(active = true, codesRemaining = 8),
                        onSetUp = {},
                        onConfirm = {},
                        onNewCodes = {},
                        onTurnOff = {},
                        onBack = {},
                        guard = { _, then -> then() }
                    )
                }
            }
        }
        compose.waitForIdle()
        val screen = compose.activity.window.decorView.width.toFloat()
        for (label in listOf(R.string.zf_new_codes, R.string.zf_disable)) {
            val text = compose.activity.getString(label)
            val node = compose.onNodeWithText(text, useUnmergedTree = true).fetchSemanticsNode()
            val layouts = mutableListOf<TextLayoutResult>()
            val _ = node.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(layouts)
            val layout = layouts.single()
            if (label == R.string.zf_disable) assertEquals("$text: lines", 1, layout.lineCount)
            assertTrue("$text: beyond the screen edge", node.boundsInRoot.right <= screen)
        }
    }
}
