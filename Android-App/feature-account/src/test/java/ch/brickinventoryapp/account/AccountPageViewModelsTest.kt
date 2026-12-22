package ch.brickinventoryapp.account

import ch.brickinventoryapp.account.ui.viewmodel.DevicesViewModel
import ch.brickinventoryapp.account.ui.viewmodel.ProfileViewModel
import ch.brickinventoryapp.account.ui.viewmodel.SecondFactorViewModel
import ch.brickinventoryapp.data.message.MessageQueue
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.session.GuestShares
import ch.brickinventoryapp.dataapi.session.RequestBinding
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.dataremote.testing.RowsServer
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.dataremote.testing.testPasskeyOrigin
import ch.brickinventoryapp.dataremote.testing.text
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.testing.SessionFake
import ch.brickinventoryapp.state.testing.shown
import ch.brickinventoryapp.state.testing.testSession
import ch.brickinventoryapp.uistate.PasskeyAnswer
import ch.brickinventoryapp.uistate.StepUpKind
import ch.brickinventoryapp.uistate.errorMessage
import ch.brickinventoryapp.uistate.loading
import ch.brickinventoryapp.uistate.running
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.time.Instant

/**
 * The account page's ViewModels (profile, devices, second factor), run against a test server; each is
 * observed as its card observes it, so loading on showing is part of every case.
 *
 * Counter-checks:
 *  - The check `list.none { it.current }` removed from redeemQuestion():
 *    "without a recognized own device, nothing is revoked" red — the
 *    confirmation went ahead.
 *  - Patch patch devices-question-stays-after-refusal (prompt cleared only on
 *    success): "a refused sign-out closes the question …" red. Patch
 *    patch devices-end-others-with-password: "other devices go in one request …" red.
 *  - The call `sessionService.logout()` removed from ProfileViewModel.changePassword(): "nach dem Passwortwechsel wird abgemeldet" red.
 *  - In secondFactor() `successText` no longer reported: "der bestätigte zweite Faktor zeigt die Codes" red on the message.
 *  - In asDevice() `.minOrNull()` → `.maxOrNull()`: "die Geräteliste zeigt Vollzugriff und die frühere Frist" red (2027 instead of 2026);
 *    `accesses` ignored when counting: "ein schon entwertetes Gerät zählt nicht" red.
 *  - In declined() `codeNeeded` not set: "without a code the second factor requires the code field …" red; in changePassword()
 *    the code not passed to changePassword(): same check red (no
 *    "code" in the body).
 *  - In setUpSecondFactorOne() `d.otpauth` taken unchecked:
 *    "a foreign address instead of otpauth is not opened" red.
 *  - Patch step-up-proof-dropped (disableSecondFactor() sends no code): "new codes and turning off send
 *    the code from the step-up dialog" red. saveProfile() without the step-up (always StepUpProof()):
 *    "a new address asks for the password first …" red (no dialog). In StepUpGate.confirm() the prompt
 *    closed on every answer: "a wrong code keeps the dialog open …" red. StepUpGate.run() ignoring a
 *    refusal of an unasked step: "a profile the server asks a proof for …" red.
 *  - Patch patch profile-mail-not-sent-silent (`emailSent` not
 *    evaluated): "eine neue E-Mail ohne gesendete Mail …" red. Patch
 *    patch profile-reload-clears-error (fetchProfile() clears the
 *    error with withoutError()): same check red on "übersteht das Neuladen".
 *  - Patch patch account-does-not-load-on-observe (the refresh on observing for
 *    devices and second factor removed): "devices and second factor load as soon as …" red.
 *  - Patch patch account-page-does-not-load (the refresh on observing the account page
 *    removed): "profile loads with the account page …" red.
 *  - deleteAccount() with `asked = false` → "deleting the account asks for the proof first …" red
 *    (a DELETE before the dialog); its `sessionService.logout()` removed → same check red (not signed out);
 *    its logout without GuestShares.REMOVE → same check red (20.12.2026, not yet run).
 *  - Patch step-up-passkey-any-rpid (no rpId check in passkeyStepUp): "a passkey for another server …" red.
 *    StepUpGate.confirmWithPasskey() sending the code field instead of `passkey` → "with the second factor a
 *    passkey proves …" red (no passkey in the body).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class AccountPageViewModelsTest {

    private val clock = TestCoroutineScheduler()
    private val tick = UnconfinedTestDispatcher(clock)
    private lateinit var server: RowsServer
    private lateinit var cacheDir: File
    private lateinit var channel: MessageChannel
    private lateinit var profile: ProfileViewModel
    private lateinit var devices: DevicesViewModel
    private lateinit var factor: SecondFactorViewModel
    private lateinit var session: Session

    @Volatile private var loggedOut = false

    private fun response(body: String, code: Int = 200) = TestApi.response(body, code)

    /** On the turn, a state is there once the pending steps have run, or never. */
    private fun until(was: String, condition: () -> Boolean) {
        clock.runCurrent()
        assertTrue(was, condition())
    }

    private val profileSession = SessionFake { loggedOut = true }

    @Before
    fun setUp() {
        Dispatchers.setMain(tick)
        server = RowsServer()
        cacheDir = File(System.getProperty("java.io.tmpdir"), "bim-konto-${System.nanoTime()}")
        cacheDir.mkdirs()
        channel = MessageQueue()
        session = testSession()
        val account = testAccountRepository(server.api)
        profile = ProfileViewModel(account, channel, session, profileSession, testPasskeyOrigin())
        devices = DevicesViewModel(account, channel, SessionFake { loggedOut = true }, RequestBinding.NONE)
        factor = SecondFactorViewModel(account, channel, session, testPasskeyOrigin())
    }

    @After
    fun tearDown() {
        server.shutdown()
        server.checkReadIn()
        cacheDir.deleteRecursively()
        Dispatchers.resetMain()
    }

    @Test
    fun `devices and second factor load as soon as someone observes their state`() {
        clock.runCurrent()
        assertEquals("no fetch without an observer", 0, server.requestCount)
        server.enqueue(response(devices(currentAlong = true)))
        val devicesPage = CoroutineScope(tick).launch { devices.devicesState.collect {} }
        until("devices") { devicesList().devices.size == 3 && !devicesList().fetch.loading }
        server.enqueue(response("""{"success":true,"active":true,"codes_left":8}"""))
        val factorPage = CoroutineScope(tick).launch { factor.secondFactorState.collect {} }
        until("second factor") { factorState().active == true && factorState().codesRemaining == 8 }
        devicesPage.cancel()
        factorPage.cancel()
        assertEquals(2, server.requestCount)
    }

    @Test
    fun `profile loads with the account page, not with the start password form`() {
        val mask = CoroutineScope(tick).launch { profile.accountState.collect {} }
        clock.runCurrent()
        assertEquals("the mask loads nothing", 0, server.requestCount)
        server.enqueue(response("""{"success":false,"error":"aus"}""", 500))
        val page = CoroutineScope(tick).launch { profile.accountPage.collect {} }
        until("profile fetched") { server.requestCount == 1 }
        assertEquals("/api/v2/auth/profile", server.takeRequest().path)
        mask.cancel()
        page.cancel()
    }

    private fun devices(currentAlong: Boolean) = """{"success":true,"tokens":[
        {"token_id":"a1","label":"Telefon","current":$currentAlong},
        {"token_id":"b2","label":"Tablet"},
        {"token_id":"c3","label":"Alt"}]}"""

    @Test
    fun `other devices go in one request after the question, the own one stays`() {
        server.enqueue(response(devices(currentAlong = true)))
        devices.shown { it.devicesState }
        until("list") { devicesList().devices.size == 3 && !devicesList().fetch.loading }
        server.takeRequest()

        devices.redeemQuestion(null)
        until("confirmation") { devicesList().prompt?.tokenId == null && devicesList().prompt != null }
        assertEquals("no request before the question is answered", 1, server.requestCount)
        server.enqueue(response("""{"success":true,"deleted":0,"accesses":2}"""))
        server.enqueue(response(devices(currentAlong = true)))
        devices.redeemConfirm()
        until("reloaded") { server.requestCount == 3 && !devicesList().fetch.loading }

        val r = server.takeRequest()
        assertTrue(r.path.orEmpty(), r.path.orEmpty().endsWith("/settings/sessions/end-others"))
        val body = JSONObject(r.body.readUtf8())
        assertTrue("$body", body.getBoolean("accesses") && body.isNull("password") && body.isNull("code"))
        assertNull(devicesList().prompt)
        assertEquals("m${R.plurals.tokens_revoked_n}:2", channel.text)
    }

    @Test
    fun `a foreign device is signed out after the question, without password or code`() {
        server.enqueue(response(devices(currentAlong = true)))
        devices.shown { it.devicesState }
        until("list") { devicesList().devices.size == 3 && !devicesList().fetch.loading }
        server.takeRequest()

        devices.redeemQuestion("b2")
        assertEquals("b2", devicesList().prompt?.tokenId)
        server.enqueue(response("""{"success":true,"deleted":1}"""))
        server.enqueue(response(devices(currentAlong = true)))
        devices.redeemConfirm()
        until("done") { server.requestCount == 3 && devicesList().prompt == null }
        val r = server.takeRequest()
        assertEquals("DELETE", r.method)
        assertTrue(r.path.orEmpty(), r.path.orEmpty().endsWith("/settings/tokens/b2"))
        val body = JSONObject(r.body.readUtf8())
        assertTrue("$body", body.isNull("password") && body.isNull("code"))
        assertEquals("t${R.string.tokens_revoked}", channel.text)
    }

    @Test
    fun `a refused sign-out closes the question and reports the reason`() {
        server.enqueue(response(devices(currentAlong = true)))
        devices.shown { it.devicesState }
        until("list") { devicesList().devices.size == 3 && !devicesList().fetch.loading }
        devices.redeemQuestion("b2")
        server.enqueue(response("""{"success":false,"error":"Gerät gesperrt"}""", 400))
        devices.redeemConfirm()
        until("refusal") { channel.text != null }
        assertNull("no question left that cannot be answered", devicesList().prompt)
        assertEquals("Gerät gesperrt", channel.text)
        assertEquals("the list stays", 3, devicesList().devices.size)
    }

    @Test
    fun `the device list shows full access and the earlier deadline`() {
        server.enqueue(
            response(
                """{"success":true,"tokens":[
            {"token_prefix":"abcd1234","token_id":"abcd1234abcd1234","label":"Rechner","created_at":"2026-01-01T00:00:00Z",
             "last_used":null,"expires_at":"2027-03-01T00:00:00Z","hard_expires_at":"2026-12-01T00:00:00Z",
             "never_expires":false,"scope":"voll","ip_range":"192.168.1.0/24","rotated_at":"2026-09-01T00:00:00Z","current":false},
            {"token_prefix":"ffff0000","token_id":"ffff0000ffff0000","label":"","created_at":"2026-01-01T00:00:00Z",
             "last_used":null,"expires_at":null,"hard_expires_at":null,"never_expires":true,"scope":"app",
             "ip_range":null,"rotated_at":"2026-10-01T00:00:00Z","current":true}]}"""
            )
        )
        devices.shown { it.devicesState }
        until("list") { devicesList().devices.size == 2 }
        val (full, own) = devicesList().devices
        assertTrue(full.fullAccess)
        assertEquals(Instant.parse("2026-12-01T00:00:00Z"), full.expiresAt)
        assertEquals("192.168.1.0/24", full.ipArea)
        assertFalse(own.fullAccess)
        assertEquals("unbegrenzt", null, own.expiresAt)
        assertEquals("—", own.name)
    }

    @Test
    fun `an already invalidated device does not count`() {
        server.enqueue(response(devices(currentAlong = true)))
        devices.shown { it.devicesState }
        until("list") { devicesList().devices.size == 3 && !devicesList().fetch.loading }
        devices.redeemQuestion(null)
        server.enqueue(response("""{"success":true,"deleted":1,"accesses":0}"""))
        server.enqueue(response(devices(currentAlong = true)))
        devices.redeemConfirm()
        until("reloaded") { server.requestCount == 3 && !devicesList().fetch.loading }
        assertEquals("m${R.plurals.tokens_revoked_n}:0", channel.text)
    }

    @Test
    fun `without a recognized own device nothing is invalidated`() {
        server.enqueue(response(devices(currentAlong = false)))
        devices.shown { it.devicesState }
        until("list") { devicesList().devices.size == 3 && !devicesList().fetch.loading }

        devices.redeemQuestion(null)
        until("error") { devicesList().fetch.errorMessage != null }
        assertEquals("t${R.string.tokens_self_unknown}", devicesList().fetch.errorMessage.text)
        assertNull(devicesList().prompt)
        assertEquals(1, server.requestCount)
    }

    @Test
    fun `after the password change it signs out`() {
        server.enqueue(response("""{"success":true}"""))
        profile.changePassword("alt", "neuNeuNeu123!")
        until("message") { channel.text != null }

        assertTrue(loggedOut)
        assertEquals("t${R.string.account_password_changed}", channel.text)
        assertFalse(profile.accountState.value.save.running)
    }

    @Test
    fun `a rejected password change does not report to sign out`() {
        server.enqueue(response("""{"success":false,"error":"Aktuelles Passwort falsch","code":"passwort_falsch"}""", 400))
        profile.changePassword("falsch", "neuNeuNeu123!")
        until("error") { profile.accountState.value.save.errorMessage != null }

        assertFalse(loggedOut)
        // The rejection comes as an error status with the server's message.
        assertEquals("Aktuelles Passwort falsch", profile.accountState.value.save.errorMessage.text)
        assertNull(channel.text)
    }

    @Test
    fun `the confirmed second factor shows the codes`() {
        factorShown(active = false)
        server.enqueue(response("""{"success":true,"codes":["aaaa-1111","bbbb-2222"]}"""))
        factor.confirmSecondFactor(" 123456 ")
        until("codes") { factorState().codes.isNotEmpty() }

        val z = factorState()
        assertEquals(true, z.active)
        assertEquals(2, z.codesRemaining)
        assertNull(z.secret)
        assertFalse(z.fetch.loading)
        assertEquals("t${R.string.zf_enabled}", channel.text)
        // The code goes out without spaces.
        assertTrue(server.takeRequest().body.readUtf8().contains("\"123456\""))
    }

    @Test
    fun `a foreign address instead of otpauth is not opened`() {
        factorShown(active = false)
        server.enqueue(
            response(
                """{"success":true,"secret":"JBSWY3DPEHPK3PXP",
            "otpauth":"intent://totp/#Intent;scheme=otpauth;end"}"""
            )
        )
        factor.setUpSecondFactorOne("Mein-Passwort-1")
        until("setup") { factorState().secret != null }
        assertNull("only otpauth:// goes to ACTION_VIEW", factorState().otpauth)
        assertEquals("the key stays for typing it in", "JBSWY3DPEHPK3PXP", factorState().secret)

        val real = "otpauth://totp/BrickInventory%3Abrickfan?secret=JBSWY3DPEHPK3PXP"
        server.enqueue(response("""{"success":true,"secret":"JBSWY3DPEHPK3PXQ","otpauth":"$real"}"""))
        factor.setUpSecondFactorOne("Mein-Passwort-1")
        until("second setup") { factorState().secret == "JBSWY3DPEHPK3PXQ" }
        assertEquals(real, factorState().otpauth)
    }

    @Test
    fun `without a code the second factor requires the code field, with a code the change goes through`() {
        server.enqueue(response("""{"success":false,"error":"Bitte den Code eingeben.","code":"second_factor_required"}""", 400))
        profile.changePassword("alt", "neuNeuNeu123!")
        until("refusal") { profile.accountState.value.save.errorMessage != null }
        assertTrue("the code field appears", profile.accountState.value.codeNeeded)
        assertFalse(loggedOut)
        server.takeRequest()

        server.enqueue(response("""{"success":true}"""))
        profile.changePassword("alt", "neuNeuNeu123!", " 123456 ")
        until("abgemeldet") { loggedOut }
        assertTrue(server.takeRequest().body.readUtf8().contains("\"code\":\"123456\""))
    }

    private fun devicesList() = devices.devicesState.value
    private fun factorState() = factor.secondFactorState.value
    private fun stepUp() = profile.stepUp.value ?: factor.stepUp.value

    private fun status(active: Boolean) =
        response("""{"success":true,"active":$active,"codes_left":${if (active) 8 else 0}}""")

    /** The second-factor card is shown and has loaded the status; its request is taken. */
    private fun factorShown(active: Boolean) {
        server.enqueue(status(active))
        factor.shown { it.secondFactorState }
        until("status") { factorState().active == active }
        server.takeRequest()
    }

    /** The profile's dialog asks the server which proof it needs; [active] is the answer. */
    private fun profileAsksFactor(active: Boolean) = server.enqueue(status(active))

    /** The status request the dialog made before opening; taken so the next one is the step. */
    private fun takeStatusRequest() =
        assertEquals("/api/v2/auth/second-factor", server.takeRequest().path)

    @Test
    fun `a new address asks for the password first and sends it as password_current`() {
        profileAsksFactor(active = false)
        profile.saveProfile("brickfan2", "brickfan@example.org", "", "")
        until("dialog") { stepUp()?.kind == StepUpKind.PASSWORD }
        assertEquals("only the status before the proof", 1, server.requestCount)
        takeStatusRequest()
        server.enqueue(response("""{"success":true}"""))
        server.enqueue(response("""{"success":true,"user":{"id":1,"username":"brickfan2"}}"""))
        profile.stepUpConfirm("Mein-Passwort-1")
        until("saved") { profile.accountState.value.message != null }
        val body = JSONObject(server.takeRequest().body.readUtf8())
        assertEquals("brickfan2", body.getString("username"))
        assertEquals("Mein-Passwort-1", body.getString("password_current"))
        assertNull("the dialog closes", stepUp())
        assertEquals("t${R.string.account_saved}", profile.accountState.value.message.text)
    }

    @Test
    fun `a profile the server asks a proof for opens the dialog after all`() {
        server.enqueue(response("""{"success":true,"user":{"id":1,"username":"brickfan","email":"a@example.org"}}"""))
        profile.loadProfile()
        until("profile") { profile.accountState.value.profile != null }
        server.takeRequest()
        server.enqueue(
            response("""{"success":false,"error":"Bitte bestätigen","code":"current_password_required","step_up":"password"}""", 400)
        )
        profile.saveProfile("brickfan2", "a@example.org", "", "")
        until("dialog") { stepUp()?.kind == StepUpKind.PASSWORD }
        assertNull("the refusal is no card error", profile.accountState.value.save.errorMessage)
    }

    @Test
    fun `new codes and turning off send the code from the step-up dialog`() {
        factorShown(active = true)
        factor.renewSecondFactorCodes()
        until("dialog") { stepUp()?.kind == StepUpKind.CODE }
        server.enqueue(response("""{"success":true,"codes":["aaaa-1111","bbbb-2222"]}"""))
        factor.stepUpConfirm(" 123456 ")
        until("codes") { factorState().codes.size == 2 }
        val renew = server.takeRequest()
        assertTrue(renew.path.orEmpty(), renew.path.orEmpty().endsWith("/second-factor/codes"))
        assertEquals("123456", JSONObject(renew.body.readUtf8()).getString("code"))

        factor.disableSecondFactor()
        until("dialog") { stepUp()?.kind == StepUpKind.CODE }
        server.enqueue(response("""{"success":true}"""))
        factor.stepUpConfirm("aaaa-1111")
        until("off") { factorState().active == false }
        val off = server.takeRequest()
        assertTrue(off.path.orEmpty(), off.path.orEmpty().endsWith("/second-factor/disable"))
        assertEquals("aaaa-1111", JSONObject(off.body.readUtf8()).getString("code"))
        assertEquals("t${R.string.zf_disabled}", channel.text)
    }

    @Test
    fun `a wrong code keeps the dialog open with the reason, cancelling sends nothing`() {
        factorShown(active = true)
        factor.disableSecondFactor()
        until("dialog") { stepUp() != null }
        server.enqueue(
            response("""{"success":false,"error":"Der Code stimmt nicht","code":"second_factor_wrong","step_up":"second_factor"}""", 400)
        )
        factor.stepUpConfirm("000000")
        until("reason") { stepUp()?.error != null }
        assertEquals("Der Code stimmt nicht", stepUp()?.error.text)
        assertNull("the card shows no error", factorState().fetch.errorMessage)
        assertEquals(true, factorState().active)
        val before = server.requestCount
        factor.stepUpCancel()
        clock.runCurrent()
        assertNull(stepUp())
        assertEquals(before, server.requestCount)
    }

    @Test
    fun `a new e-mail reports the link and shows it as pending`() {
        profileAsksFactor(active = false)
        server.enqueue(response("""{"success":true,"emailChanged":true,"emailSent":true}"""))
        server.enqueue(
            response(
                """{"success":true,"user":{"id":1,"username":"brickfan","email":"alt@example.org",
            "email_verified":true,"new_email":"neu@example.org"}}"""
            )
        )
        profile.saveProfile("brickfan", " neu@example.org ", "", "")
        until("dialog") { stepUp() != null }
        profile.stepUpConfirm("Mein-Passwort-1")
        until("neu geladen") { profile.accountState.value.profile != null }
        assertEquals(R.string.account_email_link_sent, (profile.accountState.value.message as Message.Resource).id)
        assertNull(profile.accountState.value.save.errorMessage)
        assertEquals("the old address counts", "alt@example.org", profile.accountState.value.profile?.email)
        assertEquals("neu@example.org", profile.accountState.value.profile?.emailNew)
    }

    @Test
    fun `a new e-mail without a sent mail reports an error instead of saved`() {
        profileAsksFactor(active = false)
        server.enqueue(response("""{"success":true,"emailChanged":true,"emailSent":false}"""))
        server.enqueue(
            response(
                """{"success":true,"user":{"id":1,"username":"brickfan","email":"alt@example.org",
            "email_verified":true,"new_email":"neu@example.org"}}"""
            )
        )
        profile.saveProfile("brickfan", "neu@example.org", "", "")
        until("dialog") { stepUp() != null }
        profile.stepUpConfirm("Mein-Passwort-1")
        until("neu geladen") { profile.accountState.value.profile != null }
        assertEquals(
            "the error survives the reload",
            "t${R.string.account_email_not_sent}",
            profile.accountState.value.save.errorMessage.text
        )
        assertNull("no “saved”", profile.accountState.value.message)
    }

    // ── Deleting the own account ──────────────────────────────────────────────

    @Test
    fun `deleting the account asks for the proof first, sends it and signs out`() {
        profileAsksFactor(active = false)
        profile.deleteAccount()
        until("dialog") { stepUp()?.kind == StepUpKind.PASSWORD }
        assertEquals("only the status before the proof", 1, server.requestCount)
        takeStatusRequest()
        server.enqueue(response("""{"success":true}"""))
        profile.stepUpConfirm("Mein-Passwort-1")
        until("signed out") { loggedOut }
        assertEquals("the received shares go with the account", GuestShares.REMOVE, profileSession.guestShares)
        val delete = server.takeRequest()
        assertEquals("DELETE", delete.method)
        assertTrue(delete.path.orEmpty(), delete.path.orEmpty().endsWith("/api/v2/auth/account"))
        assertEquals("Mein-Passwort-1", JSONObject(delete.body.readUtf8()).getString("password"))
        assertNull("the dialog closes", stepUp())
        assertEquals("t${R.string.account_deleted}", channel.text)
    }

    @Test
    fun `with the second factor a passkey proves the step-up, its options passed on untouched`() {
        session.loginChanged("https://brick.example.org", true)
        profileAsksFactor(active = true)
        profile.deleteAccount()
        until("dialog") { stepUp()?.kind == StepUpKind.CODE }
        takeStatusRequest()
        server.enqueue(
            response(
                """{"success":true,"options":{"challenge":"Y2hhbGxlbmdl","rpId":"brick.example.org",
            "userVerification":"required","allowCredentials":[]}}"""
            )
        )
        server.enqueue(response("""{"success":true}"""))
        var asked: String? = null
        profile.stepUpPasskey { options ->
            asked = options
            PasskeyAnswer.Response("""{"id":"cred-1","type":"public-key","response":{"signature":"c2ln"}}""")
        }
        until("signed out") { loggedOut }
        val options = server.takeRequest()
        assertEquals("second_factor", JSONObject(options.body.readUtf8()).getString("purpose"))
        assertEquals("user verification stays required", "required", JSONObject(asked!!).getString("userVerification"))
        val delete = server.takeRequest()
        val body = JSONObject(delete.body.readUtf8())
        assertEquals("cred-1", body.getJSONObject("passkey").getString("id"))
        assertTrue("no code next to the passkey", body.isNull("code"))
    }

    @Test
    fun `a passkey for another server is not asked for, and nothing is deleted`() {
        session.loginChanged("https://brick.example.org", true)
        profileAsksFactor(active = true)
        profile.deleteAccount()
        until("dialog") { stepUp()?.kind == StepUpKind.CODE }
        takeStatusRequest()
        server.enqueue(
            response(
                """{"success":true,"options":{"challenge":"Y2hhbGxlbmdl","rpId":"evil.example",
            "userVerification":"required"}}"""
            )
        )
        var asked = false
        val before = server.requestCount
        profile.stepUpPasskey {
            asked = true
            PasskeyAnswer.Response("""{"id":"cred-1"}""")
        }
        until("reason") { stepUp()?.error != null }
        assertFalse("the picker was opened for a foreign rpId", asked)
        server.takeRequest()
        assertEquals("only the options were fetched", before + 1, server.requestCount)
        assertFalse(loggedOut)
    }
}
