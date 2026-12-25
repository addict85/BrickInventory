package ch.brickinventoryapp.ui.components

import androidx.activity.ComponentActivity
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uistate.StepUpKind
import ch.brickinventoryapp.uistate.StepUpPrompt
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The capture dialog every form shares: whichever way out, typed input is not lost without a question, an untouched
 * form closes at once, and on a phone at large font it becomes a full screen with the same rule. The step-up proof
 * built on it sends what was typed and only once something is there.
 *
 * Counter-checks:
 *   A  AddDialog closing without asking when changed → red „a filled-in form asks before it discards …“
 *   B  addFullscreen() never true → red „on a phone at large font the form fills the screen …“
 *   C  StepUpDialog confirmable while empty → red „the step-up proof sends what was typed …“
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port")
class AddDialogTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private var cancelled = 0
    private var confirmed = 0

    private fun text(id: Int) = compose.activity.getString(id)

    private fun showAdd(changed: Boolean, fontScale: Float = 1f) {
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale)) {
                BrickInventoryManagerTheme {
                    AddDialog("Set erfassen", "Speichern", { confirmed++ }, { cancelled++ }, changed = changed) { Text("Felder") }
                }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `an untouched form closes at once`() {
        showAdd(changed = false)
        compose.onNode(hasText(text(R.string.common_cancel))).performClick()
        compose.waitForIdle()
        assertEquals(1, cancelled)
        compose.onNode(hasText(text(R.string.record_discard_title))).assertDoesNotExist()
    }

    @Test
    fun `a filled-in form asks before it discards, and can stay`() {
        showAdd(changed = true)
        compose.onNode(hasText(text(R.string.common_cancel))).performClick()
        compose.waitForIdle()
        assertEquals("not closed yet", 0, cancelled)
        compose.onNode(hasText(text(R.string.record_discard_title))).assertExists()

        compose.onAllNodes(hasText(text(R.string.common_cancel)))[1].performClick()
        compose.waitForIdle()
        compose.onNode(hasText(text(R.string.record_discard_title))).assertDoesNotExist()
        assertEquals("staying keeps the form", 0, cancelled)

        compose.onNode(hasText(text(R.string.common_cancel))).performClick()
        compose.onNode(hasText(text(R.string.record_discard))).performClick()
        compose.waitForIdle()
        assertEquals(1, cancelled)
    }

    @Test
    fun `on a phone at large font the form fills the screen, its X asks the same`() {
        showAdd(changed = true, fontScale = 2f)
        compose.onNode(hasText(text(R.string.common_cancel))).assertDoesNotExist()
        compose.onNode(hasText("Speichern")).performClick()
        assertEquals(1, confirmed)

        compose.onNode(hasContentDescription(text(R.string.common_cancel))).performClick()
        compose.waitForIdle()
        compose.onNode(hasText(text(R.string.record_discard_title))).assertExists()
        compose.onNode(hasText(text(R.string.record_discard))).performClick()
        compose.waitForIdle()
        assertEquals(1, cancelled)
    }

    @Test
    fun `the step-up proof sends what was typed, only once something is there`() {
        val sent = mutableListOf<String>()
        compose.setContent {
            BrickInventoryManagerTheme {
                StepUpDialog(StepUpPrompt(StepUpKind.CODE), onConfirm = { sent += it }, onCancel = { cancelled++ }, onPasskey = null)
            }
        }
        val confirm = compose.onNode(hasText(text(R.string.stepup_confirm)))
        confirm.assertIsNotEnabled()
        compose.onNode(hasSetTextAction()).performTextInput("123456")
        confirm.assertIsEnabled().performClick()
        compose.waitForIdle()
        assertEquals(listOf("123456"), sent)
    }
}
