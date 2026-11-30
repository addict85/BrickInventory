package ch.brickinventoryapp.ui.components

import android.content.Context
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.text.TextLayoutResult
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The shared error text: in the theme's error colour, announced when it appears, quiet only on
 * request (rows of a list), and a [Message] reads like its sentence.
 *
 * Counter-checks (run locally):
 *   `.announce()` dropped in ErrorMessage → red “an error is shown in the error colour and announced”
 *   colour back to `onSurface` → red the same check (colour differs)
 *   `announce` parameter ignored (always announced) → red “an error inside a list stays quiet …”
 *   the Message overload passes `message.toString()` → red “a message reads like its sentence”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class ErrorMessageTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private var errorColour = Color.Unspecified

    private fun show(content: @androidx.compose.runtime.Composable () -> Unit) {
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                errorColour = MaterialTheme.colorScheme.error
                content()
            }
        }
        compose.waitForIdle()
    }

    private fun colourOf(text: String): Color {
        val node = compose.onNodeWithText(text).fetchSemanticsNode()
        val layouts = mutableListOf<TextLayoutResult>()
        node.config[SemanticsActions.GetTextLayoutResult].action?.invoke(layouts)
        return layouts.single().layoutInput.style.color
    }

    private fun liveRegion(text: String) =
        compose.onNodeWithText(text).fetchSemanticsNode().config.getOrNull(SemanticsProperties.LiveRegion)

    @Test
    fun `an error is shown in the error colour and announced`() {
        show { ErrorMessage("Speichern fehlgeschlagen") }
        assertEquals(errorColour, colourOf("Speichern fehlgeschlagen"))
        assertEquals(LiveRegionMode.Polite, liveRegion("Speichern fehlgeschlagen"))
    }

    @Test
    fun `an error inside a list stays quiet but keeps its colour`() {
        show { ErrorMessage("Auftrag 7 abgebrochen", announce = false) }
        assertNull(liveRegion("Auftrag 7 abgebrochen"))
        assertEquals(errorColour, colourOf("Auftrag 7 abgebrochen"))
    }

    @Test
    fun `a message reads like its sentence`() {
        show { ErrorMessage(Message.Resource(R.string.common_load_failed)) }
        val text = ctx.getString(R.string.common_load_failed)
        assertEquals(LiveRegionMode.Polite, liveRegion(text))
        assertEquals(errorColour, colourOf(text))
    }
}
