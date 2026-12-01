package ch.brickinventoryapp.account

import android.content.Context
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.remember
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.ui.screens.AccountRoute
import ch.brickinventoryapp.account.ui.screens.DeleteAllDataRoute
import ch.brickinventoryapp.account.ui.viewmodel.TrashViewModel
import ch.brickinventoryapp.data.testing.testTrashRepository
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The account page's passkeys card and its „Sammlung leeren“ card, run against the test server:
 * what goes out after which tap.
 *
 * Counter-checks (run locally, each red on its own):
 *   removePasskeyConfirm() with `asked = false` → red "a passkey is removed only after the question and the
 *     proof" (DELETE before the step-up dialog, without a password)
 *   the passkeys hint shown only when `available == false` → red "the card says where new passkeys are set up"
 *   DeleteAllDataCard's button calling onDelete directly → red "emptying the collection asks once …"
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class AccountAccessCardsTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = AccountWorld(ContextTexts(ctx))

    @After
    fun tearDown() = world.close()

    private fun show() {
        world.paths.responses["/api/v2/auth/profile"] = """{"success":true,"user":{"id":1,"username":"brickfan",
            "email":"brickfan@example.org","email_verified":true}}"""
        world.paths.responses["/api/v2/auth/second-factor"] = """{"success":true,"active":false,"codes_left":0}"""
        world.paths.responses["/api/v2/settings/tokens"] = """{"success":true,"tokens":[]}"""
        world.paths.responses["/api/v2/auth/passkeys"] = """{"success":true,"available":true,"passkeys":[
            {"id":3,"name":"Pixel 8","transports":"internal","created_at":"2026-09-01T10:00:00Z","last_used":null}]}"""
        world.paths.responses["/api/v2/auth/passkeys/3"] = """{"success":true,"deleted":1}"""
        world.paths.responses["/api/v2/inventory"] = """{"success":true,"sets":3,"parts":1,"minifigs":0,"trash":[11,12,13,14]}"""
        val account = world.account()
        val trash = world.t.track(TrashViewModel(testTrashRepository(world.t.api), world.t.sync, world.t.messages))
        compose.setContent {
            BrickInventoryManagerTheme {
                AccountRoute(snackbarHostState = remember { SnackbarHostState() }, account = account,
                    dataDeletion = { DeleteAllDataRoute(trash) }, onBack = {})
            }
        }
        world.settle("account page", { account.passkeys.value.passkeys.isNotEmpty() }, { account.passkeys.value })
    }

    private fun sent(request: String) = world.paths.requestsTo(request).size

    private fun tapInDialog(text: Int) {
        compose.onNode(hasText(ctx.getString(text)) and hasClickAction() and hasAnyAncestor(isDialog())).performClick()
        compose.waitForIdle()
    }

    @Test
    fun `the card says where new passkeys are set up`() {
        show()
        compose.onNodeWithText(ctx.getString(R.string.passkeys_add_in_web)).performScrollTo()
    }

    @Test
    fun `a passkey is removed only after the question and the proof`() {
        show()
        compose.onNodeWithContentDescription(ctx.getString(R.string.passkeys_remove_for, "Pixel 8"))
            .performScrollTo().performClick()
        compose.waitForIdle()
        tapInDialog(R.string.passkeys_remove_confirm)
        world.settle("step-up dialog", { true }, { null })
        assertEquals("nothing is removed before the proof", 0, sent("DELETE /api/v2/auth/passkeys/3"))
        compose.onNode(hasSetTextAction() and hasText(ctx.getString(R.string.account_password_current)))
            .performTextInput("Mein-Passwort-1")
        tapInDialog(R.string.stepup_confirm)
        world.settle("removed", { sent("DELETE /api/v2/auth/passkeys/3") == 1 }, { world.paths.requests.toList() })
        val body = JSONObject(world.paths.bodyBytes[world.paths.requests.indexOf("DELETE /api/v2/auth/passkeys/3")])
        assertEquals("the proof goes along", "Mein-Passwort-1", body.getString("password"))
    }

    @Test
    fun `emptying the collection asks once and then sends one request`() {
        show()
        compose.onNode(hasText(ctx.getString(R.string.data_delete_button)) and hasClickAction()).performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals("sent before the yes", 0, sent("DELETE /api/v2/inventory"))
        tapInDialog(R.string.data_delete_confirm)
        world.settle("emptied", { sent("DELETE /api/v2/inventory") == 1 }, { world.paths.requests.toList() })
    }
}
