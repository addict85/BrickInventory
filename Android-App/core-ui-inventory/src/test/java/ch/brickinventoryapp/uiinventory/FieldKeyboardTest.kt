package ch.brickinventoryapp.uiinventory

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.input.ImeAction
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uiinventory.ui.LocationField
import ch.brickinventoryapp.uiinventory.ui.STORAGE_LOCATION_MAX
import ch.brickinventoryapp.uiinventory.ui.SearchWithFilter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * What the keyboard and the limit say in the shared fields: the search key of the search field closes
 * the keyboard onto the hits, and a storage location names its limit instead of silently stopping.
 *
 * Counter-checks (seen red):
 *   SearchField without `imeAction = ImeAction.Search` → red “the keyboard offers search”
 *   LocationField without its LengthCount → red “the full field names its limit”
 */
@RunWith(RobolectricTestRunner::class)
class FieldKeyboardTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `the search key closes the keyboard onto the hits`() {
        compose.setContent {
            BrickInventoryManagerTheme {
                var text by mutableStateOf("")
                SearchWithFilter(value = text, onValue = { text = it }, placeholder = "Suche", activeFilter = 0, onFilter = {})
            }
        }
        val field = compose.onNode(hasSetTextAction())
        field.performTextInput("Falcon")
        val ime = field.fetchSemanticsNode().config.getOrNull(SemanticsProperties.ImeAction)
        assertEquals("the keyboard offers search", ImeAction.Search, ime)
        field.performImeAction()
        compose.waitForIdle()
        assertEquals(
            "after searching the field lets go",
            false,
            field.fetchSemanticsNode().config.getOrNull(SemanticsProperties.Focused)
        )
    }

    @Test
    fun `a full storage location names its limit`() {
        var stored = ""
        compose.setContent {
            BrickInventoryManagerTheme {
                var text by mutableStateOf("")
                LocationField(value = text, stock = emptyList(), onValue = {
                    text = it
                    stored = it
                })
            }
        }
        compose.onNode(hasSetTextAction()).performTextInput("x".repeat(STORAGE_LOCATION_MAX + 5))
        compose.waitForIdle()
        assertTrue("the input stops at the limit: ${stored.length}", stored.length <= STORAGE_LOCATION_MAX)
        val count = compose.onAllNodes(hasText("/$STORAGE_LOCATION_MAX", substring = true), useUnmergedTree = true).fetchSemanticsNodes()
        assertTrue("the full field names its limit", count.isNotEmpty())
        assertNotNull(
            "and shows itself as an error",
            compose.onNode(hasSetTextAction()).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Error)
        )
    }
}
