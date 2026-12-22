package ch.brickinventoryapp.catalog

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import ch.brickinventoryapp.catalog.ui.CatalogUiState
import ch.brickinventoryapp.catalog.ui.screens.CatalogThemeSheet
import ch.brickinventoryapp.catalog.ui.screens.CatalogYearSheet
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.CatalogThemeView
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The catalog's year and theme sheets: the years run from the newest to the oldest of the catalog, the theme list
 * narrows to the search, and a choice closes the sheet and filters.
 *
 * Counter-checks (16.12.2026, each alone, seen red):
 *   A  the years as (min..max) instead of (max downTo min) → red “the years run newest first …”
 *   B  the theme filter ignoring the search → red “the theme search narrows the list …” (Star Wars stays)
 *   C  a row's click without closing the sheet → red: both tests (the sheet stays open)
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH")
class CatalogFilterSheetsTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `the years run newest first, a choice closes the sheet and filters`() {
        val open = mutableStateOf(true)
        var chosen: Int? = -1
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                CatalogYearSheet(CatalogUiState(yearMin = 2021, yearMax = 2023), open) { chosen = it }
            }
        }
        compose.waitForIdle()
        val rows = compose.onAllNodesWithText("20", substring = true).fetchSemanticsNodes()
            .mapNotNull { it.config.getOrNull(SemanticsProperties.Text)?.joinToString() }
        assertEquals(listOf("2023", "2022", "2021"), rows)
        compose.onNode(hasText("2022") and hasClickAction()).performClick()
        compose.waitForIdle()
        assertEquals(2022, chosen)
        assertFalse("the sheet stays open", open.value)
    }

    @Test
    fun `the theme search narrows the list, a choice closes the sheet and filters`() {
        val open = mutableStateOf(true)
        var chosen: Int? = -1
        val themes = listOf(CatalogThemeView(1, "Star Wars", 12), CatalogThemeView(2, "Icons", 3))
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                CatalogThemeSheet(CatalogUiState(themes = themes), open) { chosen = it }
            }
        }
        compose.waitForIdle()
        compose.onNode(hasText("Star Wars (12)") and hasClickAction()).assertExists()
        compose.onNode(hasSetTextAction()).performTextInput("ico")
        compose.waitForIdle()
        compose.onNode(hasText("Star Wars (12)") and hasClickAction()).assertDoesNotExist()
        compose.onNode(hasText("Icons (3)") and hasClickAction()).performClick()
        compose.waitForIdle()
        assertEquals(2, chosen)
        assertFalse("the sheet stays open", open.value)
    }
}
