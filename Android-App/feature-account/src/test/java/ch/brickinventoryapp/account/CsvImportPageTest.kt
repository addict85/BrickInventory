package ch.brickinventoryapp.account

import android.content.Context
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.runtime.remember
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.ui.screens.CsvImportRoute
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The CSV import subpage with its own ViewModel, as the graph wires it: one action per kind,
 * with its columns, and the title only once.
 *
 * Counter-check (run here, 30.11.2026): `Section(title = null` in CsvImportCard replaced with
 * the page title (the card header back) → red “CSV import shows …” (title twice).
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class CsvImportPageTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = AccountWorld(ContextTexts(ctx))

    @After fun tearDown() = world.close()

    @Test
    fun `CSV import shows one action per kind with its columns and the title once`() {
        val vm = world.csvUpload()
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                Surface(color = MaterialTheme.colorScheme.background) {
                    CsvImportRoute(vm, remember { SnackbarHostState() }, onBack = {})
                }
            }
        }
        compose.waitForIdle()
        compose.onAllNodesWithText(ctx.getString(R.string.csv_upload_title), ignoreCase = true).assertCountEquals(1)
        compose.onNode(
            hasText(ctx.getString(R.string.csv_upload_sets)) and hasClickAction() and
                SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button)
        ).fetchSemanticsNode()
        // The column names stand folded; one tap opens them.
        compose.onNodeWithText(ctx.getString(R.string.csv_columns_show)).performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText(ctx.getString(R.string.csv_format_parts), useUnmergedTree = true).fetchSemanticsNode()
    }
}
