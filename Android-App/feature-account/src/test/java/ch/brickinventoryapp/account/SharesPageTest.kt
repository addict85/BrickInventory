package ch.brickinventoryapp.account

import android.content.Context
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.remember
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.ui.screens.SharesRoute
import ch.brickinventoryapp.account.ui.viewmodel.SharesViewModel
import ch.brickinventoryapp.dataapi.share.OwnShares
import ch.brickinventoryapp.dataapi.share.OwnSharesRepository
import ch.brickinventoryapp.datashare.testing.testOwnSharesRepository
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.ui.util.fmtDay
import ch.brickinventoryapp.uistate.Load
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.time.Instant

/**
 * The owner's shares page against the test server: what the list shows, what an invitation sends, and which tap
 * reaches which route.
 *
 * Counter-checks (run here, each red on its own):
 *   ShareRow without the recent accesses → red "the list shows every field …" (no „im Browser“ line)
 *   shareViews() without the prices part → red the same check (no „ohne Kaufpreise“)
 *   A  InviteForm.pricesShown ignoring the views → red "an invitation without finances …" (row enabled, true sent)
 *   B  InviteForm.pricesShown always false → red "with the finances the price switch counts …"
 *   OwnSharesRepositoryImpl.invite() leaving out `views` filtering (sending SharedView.entries) → red the same check
 *   a „Gutscheine“ BoxRow added to ViewChoice → red the same check (vouchers offered)
 *   send() without the missing() check → red "empty fields are marked …" (POST went out)
 *   InviteSection with `open = !state.invite.running` (mail ignored) → red "without a mail server …" (field enabled)
 *   refused() without the SHARE_MAIL_NOT_READY branch → red "a mail server that went away …"
 *   the Prompt's onConfirm left out → red "revoking asks first …"; SharesList calling actions.revoke directly → red there
 *   resend() calling repo.extend → red "send again and extend …"; extend() with 30 days → red there (valid_days)
 *   SharesPage without the ErrorHint branch → red "offline the page says so …"
 *   refused() without the field mapping → red "a refusal for the address stands at the field"
 *   (15.12.2026) ShareInviting.send() calling repo.invite without the gate → red "inviting and extending ask for
 *   the proof …" (no dialog); extend() without the gate → red there; SharesRoute without StepUpRoute → red there
 *   SharesViewModel.load() not keeping `languages` → red "in French the invitation is French …" (en)
 *   inviteLanguage() back to "de or else en" → red the same check (en)
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class SharesPageTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = AccountWorld(ContextTexts(ctx))
    private var offline = false

    @After
    fun tearDown() = world.close()

    private val anna = """{"id":4,"email":"anna@example.org","invitee_name":"Anna","owner_name":"Marco",
        "views":["sets","finances"],"show_purchase_prices":false,"language":"de",
        "created_at":"2026-11-02T09:00:00Z","expires_at":"2027-01-31T09:00:00Z","revoked_at":null,
        "last_opened_at":"2026-12-10T18:20:00Z","status":"active","devices":2,
        "recent":[{"occurred_at":"2026-12-01T07:45:00Z","event":"confirmed","client":"web"}]}"""
    private val ben = """{"id":3,"email":"ben@example.org","invitee_name":"Ben","owner_name":"Marco",
        "views":["parts"],"show_purchase_prices":true,"language":"de",
        "created_at":"2026-08-01T09:00:00Z","expires_at":"2026-10-30T09:00:00Z","revoked_at":null,
        "last_opened_at":null,"status":"expired","devices":0,"recent":[]}"""

    private fun show(mailReady: Boolean = true, languages: String = ""): SharesViewModel {
        val paths = world.paths.responses
        paths["/api/v2/shares"] = """{"success":true,"mail_ready":$mailReady,$languages"shares":[$anna,$ben]}"""
        for (action in listOf("extend", "revoke", "resend")) paths["/api/v2/shares/4/$action"] = """{"success":true,"share":$anna}"""
        val real = testOwnSharesRepository(world.t.api)
        val repo = object : OwnSharesRepository by real {
            override suspend fun list(): Outcome<OwnShares> = if (offline) Outcome.Failure.Network() else real.list()
        }
        val vm = world.shares(repo)
        compose.setContent {
            BrickInventoryManagerTheme { SharesRoute(vm, remember { SnackbarHostState() }, onBack = {}) }
        }
        settle(vm)
        return vm
    }

    private fun settle(vm: SharesViewModel) = world.settle("shares", { vm.state.value.fetch !is Load.Loading }, { vm.state.value })

    private fun text(id: Int, vararg args: Any) = ctx.getString(id, *args)

    private fun node(label: String): SemanticsNodeInteraction = compose.onNode(hasText(label) and !hasAnyAncestor(isDialog()))

    /** A text field, enabled or not: a disabled one has no SetText action. */
    private fun field(label: Int) = compose.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.EditableText) and hasText(text(label)))

    private fun box(label: Int) = compose.onNode(isToggleable() and hasText(text(label)))

    private fun tap(label: Int, vm: SharesViewModel) {
        compose.onNode(hasText(text(label)) and hasClickAction() and !hasAnyAncestor(isDialog())).performScrollTo().performClick()
        settle(vm)
    }

    /** GET and POST share the path /api/v2/shares; the invitation's answer goes ahead of the list's. */
    private fun answerInvite(code: Int, body: String) {
        world.paths.priority = { method, path -> if (method == "POST" && path == "/api/v2/shares") code to body else null }
    }

    private fun sent(path: String): List<String> =
        world.paths.requests.zip(world.paths.bodyBytes).filter { (r, _) -> r == "POST $path" }.map { it.second }

    @Test
    fun `the list shows every field of a share, its recent accesses included`() {
        show()
        node("Anna · anna@example.org").performScrollTo()
        node(text(R.string.share_view_sets) + ", " + text(R.string.share_view_finances) + " · " + text(R.string.shares_without_prices))
            .performScrollTo()
        // Stored by an older server: the flag without the finances; the owner has to see it.
        node(text(R.string.share_view_parts) + " · " + text(R.string.shares_with_prices)).performScrollTo()
        node(text(R.string.shares_status_active)).performScrollTo()
        node(text(R.string.shares_status_expired)).performScrollTo()
        val annaDates = compose.onNode(hasText(text(R.string.shares_devices, 2), substring = true)).performScrollTo()
            .fetchSemanticsNode().config[SemanticsProperties.Text].joinToString()
        assertTrue(
            annaDates,
            annaDates.contains(text(R.string.shares_expires, checkNotNull(fmtDay(Instant.parse("2027-01-31T09:00:00Z")))))
        )
        assertTrue(annaDates, annaDates.contains(text(R.string.shares_last_opened, "")))
        compose.onNode(hasText(text(R.string.shares_never_opened), substring = true)).performScrollTo()
        compose.onNode(hasText(text(R.string.shares_event_confirmed), substring = true)).performScrollTo()
        compose.onNode(hasText(text(R.string.shares_client_web), substring = true)).performScrollTo()
    }

    @Test
    fun `an invitation without finances shows no purchase prices, sends the chosen views, the validity and the language, and offers no vouchers`() {
        val vm = show()
        assertTrue(
            "vouchers offered",
            compose.onAllNodes(isToggleable() and hasText(text(R.string.vouchers_title))).fetchSemanticsNodes().isEmpty()
        )
        field(R.string.shares_email).performScrollTo().performTextInput("carla@example.org")
        field(R.string.shares_invitee_name).performScrollTo().performTextInput("Carla")
        field(R.string.shares_owner_name).performScrollTo().performTextInput("Marco")
        box(R.string.share_view_wanted).performScrollTo().performClick()
        // On by default, but it is a part of the finances: without them neither shown as on nor sent.
        box(R.string.shares_purchase_prices).performScrollTo().assertIsNotEnabled().assertIsOff()
        compose.onNode(
            hasText(ctx.resources.getQuantityString(R.plurals.shares_days, 30, 30)) and hasClickAction()
        ).performScrollTo().performClick()
        answerInvite(200, """{"success":true,"share":$anna}""")
        tap(R.string.shares_invite, vm)
        val body = JSONObject(sent("/api/v2/shares").single())
        assertEquals("carla@example.org", body.getString("email"))
        assertEquals("Carla", body.getString("invitee_name"))
        assertEquals("Marco", body.getString("owner_name"))
        assertEquals(JSONArray(listOf("sets", "wanted")).toString(), body.getJSONArray("views").toString())
        assertEquals(false, body.getBoolean("show_purchase_prices"))
        assertEquals(30, body.getInt("valid_days"))
        assertEquals("de", body.getString("language"))
        assertEquals(Message.Resource(R.string.shares_invited, listOf("carla@example.org")), world.t.messages.message.value)
    }

    @Test
    fun `with the finances the price switch counts and goes along`() {
        val vm = show()
        field(R.string.shares_email).performScrollTo().performTextInput("carla@example.org")
        field(R.string.shares_invitee_name).performScrollTo().performTextInput("Carla")
        box(R.string.share_view_finances).performScrollTo().performClick()
        box(R.string.shares_purchase_prices).performScrollTo().assertIsEnabled().assertIsOn()
        answerInvite(200, """{"success":true,"share":$anna}""")
        tap(R.string.shares_invite, vm)
        assertEquals(true, JSONObject(sent("/api/v2/shares").single()).getBoolean("show_purchase_prices"))
        box(R.string.shares_purchase_prices).performScrollTo().performClick()
        field(R.string.shares_email).performScrollTo().performTextInput("carla@example.org")
        field(R.string.shares_invitee_name).performScrollTo().performTextInput("Carla")
        tap(R.string.shares_invite, vm)
        assertEquals(false, JSONObject(sent("/api/v2/shares").last()).getBoolean("show_purchase_prices"))
    }

    /** Sends the invitation of [show]'s page; returns the language the request names. */
    private fun inviteLanguageSent(vm: SharesViewModel): String {
        field(R.string.shares_email).performScrollTo().performTextInput("carla@example.org")
        field(R.string.shares_invitee_name).performScrollTo().performTextInput("Carla")
        answerInvite(200, """{"success":true,"share":$anna}""")
        tap(R.string.shares_invite, vm)
        return JSONObject(sent("/api/v2/shares").single()).getString("language")
    }

    @Test
    @Config(qualifiers = "fr-rCH-w411dp-h891dp-port-xxhdpi")
    fun `in French the invitation is French where the server offers it`() {
        val vm = show(languages = """"languages":["de","en","fr","it"],""")
        assertEquals("fr", inviteLanguageSent(vm))
    }

    @Test
    @Config(qualifiers = "fr-rCH-w411dp-h891dp-port-xxhdpi")
    fun `in French an older server gets an English invitation`() {
        assertEquals("en", inviteLanguageSent(show()))
    }

    @Test
    fun `empty fields are marked and nothing is sent`() {
        val vm = show()
        box(R.string.share_view_sets).performScrollTo().performClick()
        tap(R.string.shares_invite, vm)
        assertEquals(emptyList<String>(), sent("/api/v2/shares"))
        for (missing in listOf(R.string.shares_email_missing, R.string.shares_name_missing, R.string.shares_views_missing)) {
            node(text(missing)).performScrollTo()
        }
    }

    @Test
    fun `without a mail server the form is locked and says why`() {
        val vm = show(mailReady = false)
        node(text(R.string.shares_mail_missing)).performScrollTo()
        field(R.string.shares_email).assertIsNotEnabled()
        compose.onNode(hasText(text(R.string.shares_invite)) and hasClickAction()).performScrollTo().assertIsNotEnabled()
        vm.invite("de")
        settle(vm)
        assertEquals(emptyList<String>(), sent("/api/v2/shares"))
    }

    @Test
    fun `a mail server that went away since loading locks the form at the refusal`() {
        val vm = show()
        field(R.string.shares_email).performScrollTo().performTextInput("carla@example.org")
        field(R.string.shares_invitee_name).performScrollTo().performTextInput("Carla")
        answerInvite(503, """{"success":false,"error":"Kein Mailserver","code":"share_mail_not_ready"}""")
        tap(R.string.shares_invite, vm)
        assertEquals(1, sent("/api/v2/shares").size)
        node(text(R.string.shares_mail_missing)).performScrollTo()
        field(R.string.shares_email).assertIsNotEnabled()
    }

    @Test
    fun `a refusal for the address stands at the field`() {
        val vm = show()
        field(R.string.shares_email).performScrollTo().performTextInput("carla@")
        field(R.string.shares_invitee_name).performScrollTo().performTextInput("Carla")
        answerInvite(400, """{"success":false,"error":"Bitte eine gültige E-Mail-Adresse eingeben.","code":"share_email_invalid"}""")
        tap(R.string.shares_invite, vm)
        node("Bitte eine gültige E-Mail-Adresse eingeben.").performScrollTo()
        field(R.string.shares_email).assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.Error))
        field(R.string.shares_invitee_name).assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.Error))
    }

    @Test
    fun `revoking asks first, sends after the yes and nothing after a cancel`() {
        val vm = show()
        val revoke = hasContentDescription(text(R.string.shares_revoke) + " · Anna") and !hasAnyAncestor(isDialog())
        compose.onNode(revoke).performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals("sent before the yes", emptyList<String>(), sent("/api/v2/shares/4/revoke"))
        compose.onNode(hasText(text(R.string.common_cancel)) and hasAnyAncestor(isDialog())).performClick()
        settle(vm)
        assertEquals("sent after the cancel", emptyList<String>(), sent("/api/v2/shares/4/revoke"))
        compose.onNode(revoke).performScrollTo().performClick()
        compose.onNode(hasText(text(R.string.shares_revoke_title, "Anna"))).fetchSemanticsNode()
        compose.onNode(hasText(text(R.string.shares_revoke)) and hasAnyAncestor(isDialog())).performClick()
        settle(vm)
        assertEquals(1, sent("/api/v2/shares/4/revoke").size)
        assertEquals(Message.Resource(R.string.shares_revoked), world.t.messages.message.value)
    }

    @Test
    fun `send again and extend call their routes, and the resend sentence says the old link stops`() {
        val vm = show()
        compose.onNode(hasContentDescription(text(R.string.shares_resend) + " · Anna")).performScrollTo().performClick()
        settle(vm)
        assertEquals(1, sent("/api/v2/shares/4/resend").size)
        assertEquals(Message.Resource(R.string.shares_resent, listOf("anna@example.org")), world.t.messages.message.value)
        compose.onNode(hasContentDescription(text(R.string.shares_extend) + " · Anna")).performScrollTo().performClick()
        settle(vm)
        assertEquals(90, JSONObject(sent("/api/v2/shares/4/extend").single()).getInt("valid_days"))
        // Ben's share has expired: it can be extended, but a new link would not open it.
        assertTrue(compose.onAllNodes(hasContentDescription(text(R.string.shares_resend) + " · Ben")).fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun `inviting and extending ask for the proof the server wants and send it`() {
        val vm = show()
        val asked = mutableSetOf<String>()
        val refusal = """{"success":false,"error":"Passwort","code":"current_password_required","step_up":"password"}"""
        // Each route refuses its first call as the server does without a proof, then answers.
        world.paths.priority = { method, path ->
            when {
                method != "POST" || path !in setOf("/api/v2/shares", "/api/v2/shares/4/extend") -> null
                asked.add(path) -> 400 to refusal
                else -> 200 to """{"success":true,"share":$anna}"""
            }
        }
        fun prove() {
            compose.onNode(hasSetTextAction() and hasText(text(R.string.account_password_current)) and hasAnyAncestor(isDialog()))
                .performTextInput("Mein-Passwort-1")
            compose.onNode(hasText(text(R.string.stepup_confirm)) and hasClickAction() and hasAnyAncestor(isDialog())).performClick()
            settle(vm)
        }
        field(R.string.shares_email).performScrollTo().performTextInput("carla@example.org")
        field(R.string.shares_invitee_name).performScrollTo().performTextInput("Carla")
        tap(R.string.shares_invite, vm)
        prove()
        assertEquals(listOf("", "Mein-Passwort-1"), sent("/api/v2/shares").map { JSONObject(it).optString("password") })
        assertEquals(Message.Resource(R.string.shares_invited, listOf("carla@example.org")), world.t.messages.message.value)
        compose.onNode(hasContentDescription(text(R.string.shares_extend) + " · Anna")).performScrollTo().performClick()
        settle(vm)
        prove()
        assertEquals(listOf("", "Mein-Passwort-1"), sent("/api/v2/shares/4/extend").map { JSONObject(it).optString("password") })
    }

    @Test
    fun `offline the page says so and loads again on retry`() {
        offline = true
        val vm = show()
        node(text(R.string.error_offline_title)).fetchSemanticsNode()
        assertTrue("form shown offline", compose.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().isEmpty())
        offline = false
        tap(R.string.common_retry, vm)
        node("Anna · anna@example.org").performScrollTo()
    }
}
