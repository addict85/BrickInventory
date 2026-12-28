package ch.brickinventoryapp.login

import android.content.Context
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.onAllNodesWithText
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.login.ui.LoginOrServerStart
import ch.brickinventoryapp.model.domain.StartStateView
import ch.brickinventoryapp.model.domain.TextPartView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * While the server starts, the sign-in shows its progress instead of the form; once it has
 * started the form comes back, and a sign-in during the start still leads into the app.
 *
 * Counter-checks (run here): the form drawn next to the progress (`ServerStartDisplay(…); form()`) →
 * red “while the server starts …”; the LaunchedEffect inside the form branch → red “a sign-in during the start …”.
 * Counter-check (seen red 07.12.2026): ServerStartDisplay showing the bare codes (`step.joinToString { it.code }`)
 * → red “… the step in the app's language” (the server sends no sentence since then).
 * Counter-check (run here): the `stepDetail` Text removed from ServerStartDisplay → red “before the server has
 * counted …” (the note is missing).
 */
@RunWith(RobolectricTestRunner::class)
class ServerStartLoginTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private var start by mutableStateOf<StartStateView?>(
        StartStateView(
            ready = false,
            step = listOf(TextPartView("csv_parts"), TextPartView("csv_rows", mapOf("k" to "250"))),
            stepDetail = null,
            progress = 2.0,
            total = 5
        )
    )
    private var loggedIn by mutableStateOf(false)
    private var jumps = 0

    private fun show() {
        compose.setContent {
            BrickInventoryManagerTheme { LoginOrServerStart(start, loggedIn, { jumps++ }) { Text("the form") } }
        }
        compose.waitForIdle()
    }

    private fun shown(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `while the server starts the progress stands instead of the form, the step in the app's language`() {
        show()
        assertTrue(shown(ctx.getString(R.string.startup_title)))
        val step = ctx.getString(R.string.startup_step_csv_parts) + " · " + ctx.getString(R.string.startup_step_csv_rows, "250")
        assertTrue(step, shown(step))
        assertTrue("the form stands next to the progress", !shown("the form"))
        start = null
        compose.waitForIdle()
        assertTrue(shown("the form"))
        assertTrue(!shown(ctx.getString(R.string.startup_title)))
    }

    @Test
    fun `before the server has counted, the start still shows a progress and the server's note`() {
        start = StartStateView(ready = false, step = emptyList(), stepDetail = "Katalog wird entpackt", progress = 0.0, total = 0)
        show()
        assertTrue(shown(ctx.getString(R.string.startup_title)))
        assertTrue("the note under the progress", shown("Katalog wird entpackt"))
        assertTrue("no percentage without a total", !shown("0 %") && !shown("0%"))
    }

    @Test
    fun `a sign-in during the start still leads into the app`() {
        show()
        loggedIn = true
        compose.waitForIdle()
        assertEquals(1, jumps)
    }
}
