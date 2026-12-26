package ch.brickinventoryapp.uiinventory

import androidx.activity.ComponentActivity
import androidx.compose.material3.Text
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uiinventory.ui.InstructionLine
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The instruction row the owner's set detail and a share's guest both draw: title and host, the whole row opens
 * it, and what sits beside it (the owner's delete button) is a target of its own.
 *
 * Counter-checks (14.12.2026, each alone, then reverted):
 *   A  the row's clickable with onClick = {} → red „the row opens the instruction …“ (nothing opened)
 *   C  the whole address instead of hostOf() → red: the same test (no „example.org“)
 *   B  trailing() inside the tappable row → red: the same test (the side button opened the instruction too)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class InstructionLineTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun `the row opens the instruction, the button beside it does not`() {
        var opened = 0
        compose.setContent {
            BrickInventoryManagerTheme {
                InstructionLine("Heft 1", "https://www.example.org/a.pdf", { opened++ }) { Text("Daneben") }
            }
        }
        compose.onNodeWithText("example.org").assertExists()
        compose.onNodeWithText("Daneben").performClick()
        assertEquals("the side button opened the instruction", 0, opened)
        compose.onNodeWithText("Heft 1").performClick()
        assertEquals(1, opened)
    }
}
