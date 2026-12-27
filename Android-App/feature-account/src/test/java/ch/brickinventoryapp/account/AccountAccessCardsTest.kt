package ch.brickinventoryapp.account

import android.content.Context
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.ui.AccountTarget
import ch.brickinventoryapp.account.ui.screens.AccountDeletionRoute
import ch.brickinventoryapp.account.ui.screens.AccountDevicesRoute
import ch.brickinventoryapp.account.ui.screens.AccountRoute
import ch.brickinventoryapp.account.ui.screens.AccountSecurityRoute
import ch.brickinventoryapp.account.ui.screens.DeleteAllDataRoute
import ch.brickinventoryapp.account.ui.screens.PASSKEY_ADD
import ch.brickinventoryapp.account.ui.viewmodel.TrashViewModel
import ch.brickinventoryapp.dataapi.session.BindingState
import ch.brickinventoryapp.dataapi.session.RequestBinding
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.datacollection.testing.testTrashRepository
import ch.brickinventoryapp.dataremote.testing.testPasskeyOrigin
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.state.testing.SessionFake
import ch.brickinventoryapp.ui.components.LocalPasskeysOnDevice
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.ui.util.fmtTag
import kotlinx.coroutines.flow.emptyFlow
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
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
 *   A  DeleteAllDataCard's button calling onDelete directly → red "emptying the collection asks once …"
 *   DeleteAllDataRoute without its StepUpRoute → red "once the server demands it, emptying the collection takes …"
 *   PasskeyRow / DeviceRow gluing „noch nie“ / „nie“ into the dated template again → red "rows say never used …"
 *   PasswordCard sending `false` instead of the ticked box → red "with passkeys the password change removes them …";
 *     the row shown without passkeys → red "without passkeys the password change offers no removal"
 *   DeviceRow's button named „Gerät abmelden?“ again (the dialog title) → red "another device is signed out
 *     with its own button …"; the prompt's onConfirm left out → red there too (no DELETE)
 *   DevicesViewModel.loadDevices() not reading binding.state() → red "a binding that ran out says so …" (no notice);
 *     relogin() not calling logout() → red there on the count
 *   B  BindingNotice without refusedText() → red "a device the server refuses for good …"; `unproven` never set
 *      in the mapping → red there too
 *   (not measured) PasskeysCard ignoring LocalPasskeysOnDevice → red "without a passkey
 *     provider on the device the card says why and offers no adding" (the add button is there)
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

    private val onePasskey = """{"id":3,"name":"Pixel 8","transports":"internal","created_at":"2026-09-01T10:00:00Z","last_used":null}"""

    private fun show(passkeys: String = onePasskey, binding: BindingState = BindingState.NONE, passkeysOnDevice: Boolean = true) {
        world.paths.responses["/api/v2/auth/profile"] = """{"success":true,"user":{"id":1,"username":"brickfan",
            "email":"brickfan@example.org","email_verified":true}}"""
        world.paths.responses["/api/v2/auth/second-factor"] = """{"success":true,"active":false,"codes_left":0}"""
        world.paths.responses["/api/v2/settings/tokens"] = """{"success":true,"tokens":[
            {"token_id":"b2","label":"Galaxy Tab","created_at":"2026-06-12T10:00:00Z","last_used":null,"scope":"app","request_bound":true,"request_attested":false}]}"""
        world.paths.responses["/api/v2/auth/passkeys"] = """{"success":true,"available":true,"passkeys":[$passkeys]}"""
        world.paths.responses["/api/v2/auth/change-password"] = """{"success":true}"""
        world.paths.responses["/api/v2/settings/tokens/b2"] = """{"success":true}"""
        world.paths.responses["/api/v2/auth/passkeys/3"] = """{"success":true,"deleted":1}"""
        world.paths.responses["/api/v2/inventory"] = """{"success":true,"sets":3,"parts":1,"minifigs":0,"trash":[11,12,13,14]}"""
        account = world.account(
            binding = object : RequestBinding {
                override fun afterSignIn() = Unit
                override fun state() = binding
                override val refusals = emptyFlow<BindingState>()
            },
            logins = logins,
        )
        val t = world.t
        val trash = t.track(
            TrashViewModel(
                testTrashRepository(t.api),
                t.sync,
                t.messages,
                testAccountRepository(t.api),
                t.session,
                testPasskeyOrigin(),
            )
        )
        compose.setContent {
            BrickInventoryManagerTheme {
                CompositionLocalProvider(LocalPasskeysOnDevice provides passkeysOnDevice) {
                    val bar = remember { SnackbarHostState() }
                    when (page) {
                        AccountTarget.AccountDevices -> AccountDevicesRoute(bar, account.devices) {}
                        AccountTarget.AccountSecurity -> AccountSecurityRoute(bar, account.secondFactor, account.passkeys) {}
                        AccountTarget.AccountDeletion ->
                            AccountDeletionRoute(bar, account.profile, { DeleteAllDataRoute(trash) }) { page = AccountTarget.Account }
                        else -> AccountRoute(bar, account.profile, account.passkeys, onTarget = { page = it }) {}
                    }
                }
            }
        }
        world.settle("account page", { account.passkeys.passkeysState.value.available != null }, { account.passkeys.passkeysState.value })
    }

    private lateinit var account: AccountPage

    /** Which of the account's pages is open; the rows on the account page switch it as the graph does. */
    private var page by mutableStateOf<AccountTarget>(AccountTarget.Account)

    private fun open(title: Int) {
        compose.onNode(hasText(ctx.getString(title)) and hasClickAction()).performScrollTo().performClick()
        compose.waitForIdle()
    }

    private val logins = SessionFake()

    private fun sent(request: String) = world.paths.requestsTo(request).size

    private fun tapInDialog(text: Int) {
        compose.onNode(hasText(ctx.getString(text)) and hasClickAction() and hasAnyAncestor(isDialog())).performClick()
        compose.waitForIdle()
    }

    /** New password twice, „Passwort ändern“, proof in the step-up dialog; returns the request body. */
    private fun changePassword(): JSONObject {
        fun field(label: Int) = compose.onAllNodes(hasSetTextAction() and hasText(ctx.getString(label)))[0]
        field(R.string.account_password_new).performScrollTo().performTextInput("neues-passwort-12")
        field(R.string.register_password_repeat).performScrollTo().performTextInput("neues-passwort-12")
        compose.onNode(hasText(ctx.getString(R.string.account_password_button)) and hasClickAction()).performScrollTo().performClick()
        world.settle("step-up dialog", { true }, { null })
        compose.onNode(hasSetTextAction() and hasText(ctx.getString(R.string.account_password_current)))
            .performTextInput("Mein-Passwort-1")
        tapInDialog(R.string.stepup_confirm)
        val request = "POST /api/v2/auth/change-password"
        world.settle("password changed", { sent(request) == 1 }, { world.paths.requests.toList() })
        return JSONObject(world.paths.bodyBytes[world.paths.requests.indexOf(request)])
    }

    @Test
    fun `with passkeys the password change removes them too unless unticked`() {
        show()
        compose.onNode(hasText(ctx.getString(R.string.account_password_revoke_passkeys)) and isToggleable())
            .performScrollTo().assertIsOn()
        assertTrue("passkeys go along by default", changePassword().getBoolean("passkeys_revoked"))
    }

    @Test
    fun `without passkeys the password change offers no removal`() {
        show(passkeys = "")
        compose.onAllNodes(hasText(ctx.getString(R.string.account_password_revoke_passkeys))).assertCountEquals(0)
        assertFalse(changePassword().optBoolean("passkeys_revoked", false))
    }

    /** Each row part is a whole phrase; glued together they read „zuletzt benutzt noch nie“, „läuft ab nie“. */
    @Test
    fun `rows say never used and no expiry in whole phrases`() {
        show()
        open(R.string.account_security_title)
        compose.onNodeWithText(ctx.getString(R.string.passkeys_row_hint_unused, fmtTag("2026-09-01T10:00:00Z")))
            .performScrollTo()
        page = AccountTarget.AccountDevices
        compose.waitForIdle()
        world.settle("devices", { account.devices.devicesState.value.devices.isNotEmpty() }, { account.devices.devicesState.value })
        compose.onNodeWithText(
            ctx.getString(
                R.string.tokens_row_hint,
                fmtTag("2026-06-12T10:00:00Z"),
                ctx.getString(R.string.tokens_unused),
                ctx.getString(R.string.tokens_never)
            )
        ).performScrollTo()
    }

    @Test
    fun `the card says where new passkeys are set up`() {
        show()
        open(R.string.account_security_title)
        compose.onNodeWithText(ctx.getString(R.string.passkeys_add_in_web)).performScrollTo()
    }

    @Test
    fun `without a passkey provider on the device the card says why and offers no adding`() {
        show(passkeysOnDevice = false)
        open(R.string.account_security_title)
        compose.onNodeWithText(ctx.getString(R.string.passkeys_device_needs_android14)).performScrollTo()
        compose.onAllNodes(hasTestTag(PASSKEY_ADD)).assertCountEquals(0)
        // Removing stays: a passkey made elsewhere can still be dropped from here.
        compose.onNodeWithContentDescription(ctx.getString(R.string.passkeys_remove_for, "Pixel 8")).performScrollTo()
    }

    @Test
    fun `a passkey is removed only after the question and the proof`() {
        show()
        open(R.string.account_security_title)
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
        open(R.string.account_deletion_title)
        compose.onNode(hasText(ctx.getString(R.string.data_delete_button)) and hasClickAction()).performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals("sent before the yes", 0, sent("DELETE /api/v2/inventory"))
        tapInDialog(R.string.data_delete_confirm)
        world.settle("emptied", { sent("DELETE /api/v2/inventory") == 1 }, { world.paths.requests.toList() })
    }

    @Test
    fun `once the server demands it, emptying the collection takes the password in the dialog`() {
        world.paths.priority = { method, path ->
            val proof = JSONObject(world.paths.bodyBytes.last().ifEmpty { "{}" }).optString("password")
            when {
                method != "DELETE" || path != "/api/v2/inventory" -> null
                proof.isEmpty() || proof == "null" ->
                    400 to """{"success":false,"error":"Bitte bestätigen","code":"current_password_required","step_up":"password"}"""
                else -> 200 to """{"success":true,"sets":3,"parts":1,"minifigs":0,"trash":[11,12,13,14]}"""
            }
        }
        show()
        open(R.string.account_deletion_title)
        compose.onNode(hasText(ctx.getString(R.string.data_delete_button)) and hasClickAction()).performScrollTo().performClick()
        compose.waitForIdle()
        tapInDialog(R.string.data_delete_confirm)
        world.settle("refused", { sent("DELETE /api/v2/inventory") == 1 }, { world.paths.requests.toList() })
        compose.waitForIdle()
        compose.onNode(hasSetTextAction() and hasText(ctx.getString(R.string.account_password_current)))
            .performTextInput("Mein-Passwort-1")
        tapInDialog(R.string.stepup_confirm)
        world.settle("emptied", { sent("DELETE /api/v2/inventory") == 2 }, { world.paths.requests.toList() })
        val body = JSONObject(world.paths.bodyBytes[world.paths.requests.lastIndexOf("DELETE /api/v2/inventory")])
        assertEquals("the proof goes along", "Mein-Passwort-1", body.getString("password"))
    }

    @Test
    fun `another device is signed out with its own button after one question`() {
        show()
        open(R.string.tokens_title)
        world.settle("devices", { account.devices.devicesState.value.devices.isNotEmpty() }, { account.devices.devicesState.value })
        compose.onNode(hasContentDescription(ctx.getString(R.string.tokens_revoke)) and hasClickAction())
            .performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals("sent before the yes", 0, sent("DELETE /api/v2/settings/tokens/b2"))
        tapInDialog(R.string.tokens_revoke_confirm)
        world.settle("signed out", { sent("DELETE /api/v2/settings/tokens/b2") == 1 }, { world.paths.requests.toList() })
    }

    @Test
    fun `a binding that ran out says so and signs in again from the devices card`() {
        show(binding = BindingState.FAILED)
        open(R.string.tokens_title)
        world.settle("devices", { account.devices.devicesState.value.devices.isNotEmpty() }, { account.devices.devicesState.value })
        compose.onNodeWithText(ctx.getString(R.string.tokens_binding_failed)).performScrollTo()
        compose.onNode(hasText(ctx.getString(R.string.tokens_binding_relogin)) and hasClickAction()).performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals("signed out for the new sign-in", 1, logins.logouts)
    }

    @Test
    fun `a device the server refuses for good names the operator's setting, not a new sign-in`() {
        show(binding = BindingState.REFUSED_DEVICE)
        open(R.string.tokens_title)
        world.settle("devices", { account.devices.devicesState.value.devices.isNotEmpty() }, { account.devices.devicesState.value })
        compose.onNode(hasText("REQUEST_KEY_WITHOUT_ATTESTATION", substring = true)).performScrollTo()
        compose.onAllNodes(hasText(ctx.getString(R.string.tokens_binding_relogin))).assertCountEquals(0)
        compose.onNodeWithText(ctx.getString(R.string.tokens_unproven)).assertExists()
    }

    @Test
    fun `a bound device shows no binding notice`() {
        show()
        open(R.string.tokens_title)
        world.settle("devices", { account.devices.devicesState.value.devices.isNotEmpty() }, { account.devices.devicesState.value })
        compose.onAllNodes(hasText(ctx.getString(R.string.tokens_binding_relogin))).assertCountEquals(0)
    }
}
