package ch.brickinventoryapp.ui.components

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Catalog names stay English; in a German, French or Italian UI a small hint says so, in an English
 * UI it would only repeat the obvious and is missing.
 *
 * Counter-checks:
 *   CatalogNameHint() without the `foreignToCatalog()` check → red “in English …” (one node instead of none)
 *   CatalogNameHint() returning early always → red “in German …” (no node)
 *   A  CatalogNameHint() ignoring [part] → red “above a translated part name …”
 *   CatalogNameHint() with `german()` instead of `foreignToCatalog()` → red “in French and Italian …”
 */
@RunWith(RobolectricTestRunner::class)
class CatalogNameHintTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun hints(): Int {
        compose.setContent { BrickInventoryManagerTheme { CatalogNameHint() } }
        compose.waitForIdle()
        return compose.onAllNodesWithText(compose.activity.getString(R.string.catalog_name_english))
            .fetchSemanticsNodes().size
    }

    @Test
    @Config(sdk = [35], qualifiers = "de-rCH")
    fun `above a translated part name stands the English one, above an unknown word only the hint`() {
        compose.setContent {
            BrickInventoryManagerTheme {
                Column {
                    CatalogNameHint(part = "Brick 2 x 4")
                    CatalogNameHint(part = "Bionicle 2 x 4")
                }
            }
        }
        compose.onNodeWithText("Auf Englisch: Brick 2 x 4").assertExists()
        assertEquals(1, compose.onAllNodesWithText(compose.activity.getString(R.string.catalog_name_english)).fetchSemanticsNodes().size)
    }

    @Test
    @Config(sdk = [35], qualifiers = "de-rCH")
    fun `in German the English name is marked`() = assertEquals(1, hints())

    @Test
    @Config(sdk = [35], qualifiers = "fr-rCH")
    fun `in French the English name is marked`() = assertEquals(1, hints())

    @Test
    @Config(sdk = [35], qualifiers = "it-rCH")
    fun `in Italian the English name is marked`() = assertEquals(1, hints())

    @Test
    @Config(sdk = [35], qualifiers = "en")
    fun `in English there is no hint`() = assertEquals(0, hints())
}
