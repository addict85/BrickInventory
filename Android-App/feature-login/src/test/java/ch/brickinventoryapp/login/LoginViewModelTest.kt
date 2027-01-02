package ch.brickinventoryapp.login

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.dataapi.session.LoginStore
import ch.brickinventoryapp.dataapi.session.RequestBinding
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.datacollection.account.testing.testHouseholdRepository
import ch.brickinventoryapp.datacollection.account.testing.testManagementRepository
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.testLoginTrust
import ch.brickinventoryapp.dataremote.testing.testPasskeyOrigin
import ch.brickinventoryapp.dataremote.testing.text
import ch.brickinventoryapp.login.ui.LoginForm
import ch.brickinventoryapp.login.ui.PasskeyQuery
import ch.brickinventoryapp.login.ui.PasskeyResult
import ch.brickinventoryapp.login.ui.QrAccount
import ch.brickinventoryapp.login.ui.RefusedField
import ch.brickinventoryapp.login.ui.SetupCheck
import ch.brickinventoryapp.login.ui.viewmodel.LoginSession
import ch.brickinventoryapp.login.ui.viewmodel.LoginViewModel
import ch.brickinventoryapp.login.ui.viewmodel.QrPinRules
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.model.trust.CertificateUnresolved
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.security.CertificateQuestion
import ch.brickinventoryapp.security.PinStore
import ch.brickinventoryapp.state.testing.SessionFake
import ch.brickinventoryapp.state.testing.StorageStore
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.state.ui.FilterStore
import ch.brickinventoryapp.state.ui.ScopeService
import ch.brickinventoryapp.uistate.errorMessage
import ch.brickinventoryapp.uistate.running
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.net.ConnectException
import java.util.Base64
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap

/**
 * The sign-in ViewModel, run against a PathServer without network and a store in
 * memory.
 *
 * Counter-checks (measured 28.10.2026, kotlinc against LoginViewModel.kt; the functions named
 * below now live in its collaborators LoginSession, PasswordSignIn, QrSignIn and QrPinRules):
 *   A  in loggedIn() loginBegins() AFTER the token → red “a sign-in
 *      clears the filters, stores the token …” (the order is recorded)
 *   B  (until 07.12.2026, superseded by the neutral refusal) on the second factor the error shown even
 *      without a code → red “the first time, the second factor only asks for the code”
 *   C  in qrFailed() the sentence always set → red “a second QR attempt
 *      after a successful sign-in reports no error”
 *   E  in startSetUp() the call sessionService.logout() removed → red “a different server
 *      signs out before the new address” (since S2 the QR path only signs out after the yes, see AC)
 *   F  sameOrigin() replaced with `!=` of the raw texts → red “the
 *      same server with a trailing slash does not sign out”
 *   G  in saveServerUrl() the check adressfehler() removed → red
 *      “an http address is not saved”
 *   H  in loginWithQrToken() the check removed → red “a
 *      QR code with an http address …” (address saved, qr-login called)
 *   I  rememberPin() in loginWithQrToken() after qrLogin() → red “a
 *      QR code with a fingerprint pins before the first request” (test rewritten
 *      since O–Q: held, not remembered)
 *   O  in loginWithQrToken() back to rememberPin() instead of pinAhead() before qrLogin() →
 *      red “a failed QR code leaves no pin” and “… holds the
 *      pin …”
 *   P  the check previousPin() before the start removed → red “a QR code
 *      with a different key never silently replaces the pin”
 *   R  the check bestaetigtFingerabdruck() in loginWithQrToken()
 *      replaced with `pinSwitchInput == null` (any input is enough) → red
 *      “a QR code with a different key never silently replaces the pin” (wrongly
 *      typed-off value accepted)
 *   Q  the finally with forgetRetained() removed → red “a failed
 *      QR code leaves no pin behind” (timeout, nothing forgotten)
 *   J  LoginRequest back to a fixed neverExpires = true → red
 *      “a token without expiry only via https” (http part)
 *   K  the passkey sign-in (PasswordSignIn) without keeping the token → red “signing in with a
 *      passkey stores the token …”
 *   L  cancelled treated as NoPasskey with a sentence → red “a
 *      cancelled passkey dialog …”
 *   M  SecondFactorRefusal not read in AccountRepositoryImpl → red
 *      “the second factor accepts the passkey …” (button missing)
 *   N  passkeyInsteadOfCode() does not pass the passkey to login() →
 *      red “the second factor accepts the passkey …” (no passkey in the body)
 *   S  in fetchPasskey() RpIdFinding.FOREIGN let through → red
 *      “options for a foreign domain …” and “options without an rpId … second factor”
 *   T  RpIdFinding.MISSING let through → red “options without an rpId …”
 *   U  checkRpId() with ignoreCase and subdomains (`host.endsWith("." + rpId)`)
 *      → red “options for a foreign domain …”
 *   V  the check on the address after the dialog removed → red “the
 *      address changes during the passkey dialog …”
 *   W  FINGERPRINT_TYPE_IN = 16 → red “a QR code with a different key
 *      never silently replaces the pin” (16 characters accepted)
 *   X  mustTypeIn() without a pin back to `false` (the state before: a tap
 *      was enough on first setup) → red “a private key from the
 *      QR code only counts, on first setup, once typed off”;
 *   Y  in pairQr() the question about the account skipped (always yes) →
 *      red “a QR sign-in shows the account and server …”; patch qr-without-account-question
 *   Z  on a no, discardQr() not called → red “a no to the shown
 *      account …”; patch qr-no-without-discard
 * Counter-checks for the server switch via QR (added 12.11.2026; measurable only in CI without Gradle):
 *   AC loginWithQrToken() back to calling startSetUp() before the fetch (sign out right away) → red
 *      “a no to a different server's account …” and “… only after the yes …”;
 *      patch qr-switch-logs-out-immediately
 *   AD in qrFailed() without `!pairingWithSwitch` → red “if the pairing fails with
 *      a different server …” (error swallowed); patch qr-switch-error-swallowed
 *   AE in leavePreviousServer() without `pairingTarget(null)` → red “… only after the yes …”
 *      (signed out while requests were still going to the new server);
 *      patch qr-switch-logout-on-new
 *   AF the collector in init no longer writes the form → red “the open form and the admin
 *      checkbox survive a process death”; patch login-form-not-saved
 *   AG the line with pinLeafAhead() removed in loginWithQrToken() → red “a QR code
 *      with a server key holds it …” (the comparison in PinTrust itself: CertificatePinTest AI)
 *   AH afterCertificateQuestion() without `confirmByLeaf` → red “the server key from the QR code
 *      answers the first contact …”; confirmByLeaf adopting without the comparison → red “a QR
 *      code naming a different server key …” (run locally, seen red)
 *   AJ cancelCheck() without `check?.cancel()`, or checkServerUrl() without `cancelled?.join()` → red “a cancelled
 *      check saves nothing …” (the first address stored; the second one asked without its pairing target)
 *   AI checkServerUrl() saving without asking (straight to saveServerUrl) → red “Next saves only an
 *      address where a BrickInventory Manager answers …” (seen red)
 *   AJ asSetupCheck() without the transient branch → red “an unreachable address can be saved anyway …”
 *      (Failed instead of NotFound; seen red)
 *   AK PasswordSignIn back to failed(r) for every failure → red “a 404 at sign-in says …” (seen red)
 *   AL newTrust() without the remembered-pin check → red "a code's keys are a new permanent trust only while the
 *      address has no pin"
 *   AM confirmByLeaf() answering any kind (no PUBLIC_CHAIN) → red “a QR code with only the server key never
 *      answers an unknown CA …”; HeldPins.rememberPin() writing for good → red “… held until the yes …” and
 *      “a pairing that fails after the code answered …”; HeldPins.forget() left empty → red the latter (seen red)
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   qr-first-contact-without-retry  after the yes to the first contact the QR sign-in is not repeated
 *       → red “after the yes to the first contact the QR code signs in without a new scan”
 * Counter-check (measured 10.12.2026):
 *   passkey-reason  PasswordSignIn back to Message.Resource(login_passkey_error) on Failure → red “a passkey
 *       Android refuses names Android's reason …”
 */
@OptIn(ExperimentalCoroutinesApi::class)
class LoginViewModelTest {

    /** Records what is stored in which order. */
    private class Store(var url: String = "https://server") : LoginStore {
        val log = Collections.synchronizedList(mutableListOf<String>())
        override suspend fun serverUrlNow() = url
        override suspend fun saveServerUrl(url: String) {
            this.url = url
            log += "url:$url"
        }
        override suspend fun saveAuthToken(token: String) { log += "token:$token" }
        override suspend fun saveUsername(name: String) { log += "name:$name" }
        val pins = ConcurrentHashMap<String, String>()
        override fun rememberPin(key: String, fingerprint: String) {
            pins[key] = fingerprint
            log += "pin:$key=$fingerprint"
        }
        override fun rememberedPin(key: String): String? = pins[key]
        override fun pinAhead(key: String, fingerprint: String) { log += "vor:$key=$fingerprint" }
        override fun pinLeafAhead(key: String, leaf: String) { log += "leaf:$key=$leaf" }
        override fun forgetRetained(key: String) { log += "vergiss:$key" }
        override fun pairingTarget(url: String?) { log += "ziel:$url" }
    }

    private lateinit var paths: PathServer
    private lateinit var t: TestServices
    private lateinit var store: Store
    private lateinit var question: CertificateQuestion

    /** The filter store reports its clearing into the same log; [roots] plays the system roots. */
    private fun vm(roots: Set<String> = emptySet(), saved: SavedStateHandle = SavedStateHandle()): LoginViewModel {
        val viewStore = object : FilterStore by StorageStore() {
            override suspend fun forgetAll() { store.log += "filter-leer" }
        }
        val viewport = ScopeService(
            viewStore,
            testHouseholdRepository(t.api),
            testPartsRepository(t.api)
        )
        val logout = SessionFake { store.log += "abmelden" }
        return t.track(
            LoginViewModel(
                LoginSession(t.session, viewport, store, logout, NetworkAddressRules, RequestBinding.NONE),
                QrPinRules(store, testLoginTrust(question) { it in roots }, NetworkAddressRules),
                testAccountRepository(t.api),
                saved,
                testManagementRepository(t.api),
                testPasskeyOrigin(),
            )
        )
    }

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        paths = PathServer()
        t = TestServices(paths.onTick(), io = Dispatchers.Main)
        store = Store()
        question = CertificateQuestion()
    }

    @After
    fun tearDown() {
        t.cleanUp()
        Dispatchers.resetMain()
        paths.server.shutdown()
    }

    @Test
    fun `the open form and the admin checkbox survive a process death`() {
        val saved = SavedStateHandle()
        val first = vm(saved = saved)
        first.showLoginForm(LoginForm.REGISTER)
        first.setFullAccess(true)

        val s = vm(saved = saved.afterProcessDeath()).loginState.value
        assertEquals(LoginForm.REGISTER, s.form)
        assertTrue("admin rights stay chosen", s.fullAccess)
    }

    @Test
    fun `a sign-in empties the filters, stores the token and reports the session`() {
        paths.responses["/api/v2/auth/login"] = """{"success":true,"token":"abc","user":{"id":1,"username":"brickfan","is_admin":true},
            "token_info":{"scope":"voll","never_expires":false}}"""
        val vm = vm()
        vm.setFullAccess(true)
        vm.password.login("brickfan", "geheim")
        assertTrue("signed in", t.session.state.value.isLoggedIn)
        assertEquals(listOf("filter-leer", "token:abc", "name:brickfan"), store.log)
        assertTrue(paths.bodyBytes.single(), "\"scope\":\"voll\"" in paths.bodyBytes.single())
        assertTrue(t.session.state.value.isAdmin)
        assertFalse(vm.loginState.value.login.running)
    }

    /**
     * Without the checkbox, a token with scope "app": the account right alone does not make
     * an admin in the app, the server would reject its calls with 403.
     * Counter-check: in LoginViewModel `r.data.admin`
     * → `r.data.user?.isAdmin == true` → red “admin account without the checkbox …”.
     */
    @Test
    fun `admin account without the check mark signs in without admin rights`() {
        paths.responses["/api/v2/auth/login"] = """{"success":true,"token":"abc","user":{"id":1,"username":"brickfan","is_admin":true},
            "token_info":{"scope":"app","never_expires":false}}"""
        val vm = vm()
        vm.password.login("brickfan", "geheim")
        assertTrue("signed in", t.session.state.value.isLoggedIn)
        assertTrue(paths.bodyBytes.single(), "\"scope\":\"app\"" in paths.bodyBytes.single())
        assertFalse(t.session.state.value.isAdmin)
    }

    /**
     * The server words nothing since 07.12.2026; the app picks its own sentence from `email_sent`.
     * Counter-check (seen red 07.12.2026): register() always showing register_done → red here (mail not sent).
     */
    @Test
    fun `registering words the outcome from email_sent in the app's language`() {
        val vm = vm()
        for ((sent, sentence) in listOf(true to R.string.register_done, false to R.string.register_not_sent)) {
            paths.responses["/api/v2/auth/register"] = """{"success":true,"email_sent":$sent,"console_mode":false}"""
            vm.forms.register("neu", "neu@example.org", "", "", "Neues-Passwort-1")
            assertEquals("email_sent=$sent", "t$sentence", vm.loginState.value.message.text)
        }
    }

    /**
     * The confirmation mail's language: French where the server's registration status offers it, English from an
     * older server that names no languages (it would otherwise refuse "fr").
     * Counter-checks (seen red): registrationOpen() not keeping `languages` → red (en instead of fr);
     * register() sending appNumberLocale().language unchecked → red (fr to the older server).
     */
    @Test
    fun `registration asks for French only where the server offers it`() {
        val before = java.util.Locale.getDefault()
        java.util.Locale.setDefault(java.util.Locale.forLanguageTag("fr-CH"))
        try {
            paths.responses["/api/v2/auth/register"] = """{"success":true,"email_sent":true,"console_mode":false}"""
            for ((status, expected) in listOf(
                """{"enabled":true,"languages":["de","en","fr","it"]}""" to "fr",
                """{"enabled":true}""" to "en",
            )) {
                paths.responses["/api/v2/auth/registration-status"] = status
                t.session.loginChanged(paths.server.url("/").toString(), loggedIn = false)
                val vm = vm()
                // The sign-in screen observes the status, as when the link to the form is shown.
                val shown = CoroutineScope(Dispatchers.Main).launch { vm.registrationOpen.collect {} }
                assertEquals(true, vm.registrationOpen.value)
                val prior = paths.bodyBytes.size
                vm.forms.register("neu", "neu@example.org", "", "", "Neues-Passwort-1")
                shown.cancel()
                val body = paths.bodyBytes.drop(prior).single { "\"username\"" in it }
                assertTrue("$status → $body", "\"language\":\"$expected\"" in body)
            }
        } finally {
            java.util.Locale.setDefault(before)
        }
    }

    /** Counter-check (seen red 07.12.2026): the refusal without a code back to `ended(null)` → red here. */
    @Test
    fun `a refusal without a code reads neutral, after a code the server's sentence stands`() {
        paths.responses["/api/v2/auth/login"] = """{"success":false,"second_factor":true,"error":"Code fehlt"}"""
        paths.codes["/api/v2/auth/login"] = 401
        val vm = vm()
        vm.password.login("brickfan", "geheim")
        assertTrue("code offered", vm.loginState.value.codeNeeded)
        assertEquals("the same sentence for every refusal", "t${R.string.login_refused}", vm.loginState.value.login.errorMessage.text)
        assertFalse("No passkey button without `passkey: true`", vm.loginState.value.passkeyInsteadOfCode)

        vm.password.login("brickfan", "geheim", code = "123456")
        assertTrue("Sentence of the server", vm.loginState.value.login.errorMessage != null)
        assertEquals("Code fehlt", vm.loginState.value.login.errorMessage.text)
        assertTrue(store.log.none { it.startsWith("token:") })
    }

    /**
     * Counter-checks: `refused` on the plain 401 left null → red “a wrong password”; CODE set without a
     * code sent → red “the first ask for a code”; CREDENTIALS for every failure → red “a server error”.
     */
    @Test
    fun `only a refusal of what was typed marks the fields`() {
        val vm = vm()
        paths.codes["/api/v2/auth/login"] = 500
        paths.responses["/api/v2/auth/login"] = """{"success":false,"error":"kaputt"}"""
        vm.password.login("brickfan", "geheim")
        assertNull("a server error says nothing about the fields", vm.loginState.value.refused)

        paths.codes["/api/v2/auth/login"] = 401
        paths.responses["/api/v2/auth/login"] = """{"success":false,"error":"Falsch"}"""
        vm.password.login("brickfan", "falsch")
        assertEquals("a wrong password marks name and password", RefusedField.CREDENTIALS, vm.loginState.value.refused)

        paths.responses["/api/v2/auth/login"] = """{"success":false,"second_factor":true,"error":"Code fehlt"}"""
        vm.password.login("brickfan", "geheim")
        assertNull("the first ask for a code marks nothing", vm.loginState.value.refused)
        vm.password.login("brickfan", "geheim", code = "000000")
        assertEquals("a wrong code marks the code field", RefusedField.CODE, vm.loginState.value.refused)
    }

    /** Counter-check (01.12.2026): forgetCode() left empty → red here (the code field stayed). */
    @Test
    fun `another name forgets the code field, the server asks unknown names too`() {
        paths.responses["/api/v2/auth/login"] = """{"success":false,"second_factor":true,"passkey":true,"error":"Code fehlt"}"""
        paths.codes["/api/v2/auth/login"] = 401
        val vm = vm()
        vm.password.login("brickfna", "geheim")
        assertTrue("Codefeld", vm.loginState.value.codeNeeded)
        vm.password.forgetCode()
        assertFalse("the code field belonged to the mistyped name", vm.loginState.value.codeNeeded)
        assertFalse(vm.loginState.value.passkeyInsteadOfCode)
    }

    @Test
    fun `a second QR attempt after a successful sign-in reports no error`() {
        paths.responses["/api/v2/auth/qr-login"] = """{"success":false,"error":"Ungültiges oder abgelaufenes Token"}"""
        t.session.loggedIn(admin = false)
        val vm = vm()
        vm.qr.loginWithQrToken("https://server/", "einmalig")
        assertTrue("Response", paths.requestsTo("qr-login").isNotEmpty() && !vm.loginState.value.login.running)
        assertNull(vm.loginState.value.login.errorMessage)
        assertFalse("The same server: no sign-out: ${store.log}", store.log.contains("abmelden"))
    }

    /**
     * Signed out, a failed or planted code must not leave its address behind: the next password
     * sign-in on the normal form would go to that host.
     * Counter-check (01.12.2026): loginWithQrToken() back to saveServerUrl(newValue) before qr-login
     * for the non-switch case → red here (address B stayed), seen red.
     */
    @Test
    fun `a failed QR code while signed out keeps the previous server address`() {
        paths.responses["/api/v2/auth/qr-login"] = """{"success":false,"error":"Ungültiges oder abgelaufenes Token"}"""
        store.url = "https://a.example"
        val vm = vm()
        vm.qr.loginWithQrToken("https://b.example", "bim:x")
        assertTrue("Response", paths.requestsTo("qr-login").isNotEmpty() && !vm.loginState.value.login.running)
        assertEquals("https://a.example", store.url)
        assertEquals("Only the pairing target, ended: ${store.log}", listOf("ziel:https://b.example", "ziel:null"), store.log.toList())
    }

    private val fp = Base64.getEncoder().encodeToString(ByteArray(32) { 7 })
    private val fpOld = Base64.getEncoder().encodeToString(ByteArray(32) { 9 })

    @Test
    fun `a QR code with fingerprint holds the pin for the first request and remembers it only afterwards`() {
        paths.responses["/api/v2/auth/qr-login"] = """{"success":true,"waiting":true,"pickup":"h","code":"123456","expires_in":300}"""
        paths.responses["/api/v2/auth/qr-login/collect"] = """{"success":true,"waiting":false,"token":"abc","user":{"id":1,"username":"brickfan"}}"""
        val vm = vm(roots = setOf(fp))
        vm.qr.loginWithQrToken("https://brick.example.org/", "bim:x", fingerprint = fp)
        vm.qr.decideQrAccount(true)
        assertTrue("signed in", t.session.state.value.isLoggedIn && store.log.any { it.startsWith("vergiss:") })
        val p = store.log.toList()
        assertEquals("vor:brick.example.org:443=$fp", p.first())
        assertTrue(
            "Remembered after the address, before the token: $p",
            p.indexOf("url:https://brick.example.org") < p.indexOf("pin:brick.example.org:443=$fp") &&
                p.indexOf("pin:brick.example.org:443=$fp") < p.indexOf("token:abc")
        )
        assertEquals(fp, store.pins["brick.example.org:443"])
    }

    @Test
    fun `a QR code with a server key holds it for the pairing and forgets it afterwards, without a pin`() {
        paths.responses["/api/v2/auth/qr-login"] = """{"success":true,"waiting":true,"pickup":"h","code":"123456","expires_in":300}"""
        paths.responses["/api/v2/auth/qr-login/collect"] = """{"success":true,"waiting":false,"token":"abc","user":{"id":1,"username":"brickfan"}}"""
        val vm = vm()
        vm.qr.loginWithQrToken("https://brick.example.org/", "bim:x", leaf = fpOld)
        vm.qr.decideQrAccount(true)
        assertTrue("signed in", t.session.state.value.isLoggedIn && store.log.any { it.startsWith("vergiss:") })
        val p = store.log.toList()
        val held = p.indexOf("leaf:brick.example.org:443=$fpOld")
        assertTrue(
            "held before the first request goes to the address: $p",
            held >= 0 && held < p.indexOf("url:https://brick.example.org")
        )
        assertTrue("forgotten at the end: $p", p.indexOf("vergiss:brick.example.org:443") > held)
        assertTrue("the server key is no pin: $p", p.none { it.startsWith("pin:") })
    }

    /** The first qr-login's handshake asks for the certificate and aborts (503 instead of TLS). */
    private fun firstContactOnFirstQrLogin(
        leaf: String? = null,
        kind: CertificateUnresolved.Kind = CertificateUnresolved.Kind.FIRST_CONTACT,
        collect: String = """{"success":true,"waiting":false,"token":"abc","user":{"id":1,"username":"brickfan"}}""",
    ) {
        paths.responses["/api/v2/auth/qr-login"] = """{"success":true,"waiting":true,"pickup":"h","code":"123456","expires_in":300}"""
        paths.responses["/api/v2/auth/qr-login/collect"] = collect
        var first = true
        paths.priority = { _, path ->
            if (first && path == "/api/v2/auth/qr-login") {
                first = false
                question.report(CertificateUnresolved("brick.example.org:443", fp, kind, leaf = leaf))
                503 to """{"success":false}"""
            } else {
                null
            }
        }
    }

    private val pinsTheStore = object : PinStore {
        override fun pin(key: String) = store.rememberedPin(key)
        override fun rememberPin(key: String, fingerprint: String) = store.rememberPin(key, fingerprint)
    }

    @Test
    fun `after the yes to the first contact the QR code signs in without a new scan`() {
        firstContactOnFirstQrLogin()
        val vm = vm()
        vm.qr.loginWithQrToken("https://brick.example.org/", "bim:x")
        assertTrue("Waits for the dialog instead of „Keine Verbindung“", vm.loginState.value.login.running)
        assertNull(vm.loginState.value.login.errorMessage)

        assertTrue(question.confirm(pinsTheStore, fp))
        assertEquals("Second attempt", 2, paths.requests.count { it == "POST /api/v2/auth/qr-login" })
        vm.qr.decideQrAccount(true)
        assertTrue("signed in: ${store.log}", t.session.state.value.isLoggedIn)
        assertNull(vm.loginState.value.login.errorMessage)
    }

    @Test
    fun `the server key from the QR code answers the first contact, held until the yes to the account`() {
        firstContactOnFirstQrLogin(leaf = fpOld)
        val vm = vm()
        vm.qr.loginWithQrToken("https://brick.example.org/", "bim:x", leaf = fpOld)
        assertNull("the question is answered by the code", question.open.value)
        assertEquals("Second attempt", 2, paths.requests.count { it == "POST /api/v2/auth/qr-login" })
        val held = listOf("vor:brick.example.org:443=$fp", "vor:brick.example.org:443#blatt=$fpOld")
        assertTrue("root and server key held for the pairing: ${store.log}", store.log.containsAll(held))
        assertTrue("nothing permanent before the yes: ${store.log}", store.pins.isEmpty())
        vm.qr.decideQrAccount(true)
        assertTrue("signed in: ${store.log}", t.session.state.value.isLoggedIn)
        assertEquals("the root as the pin", fp, store.pins["brick.example.org:443"])
        assertEquals("the server key as the second pin", fpOld, store.pins["brick.example.org:443#blatt"])
    }

    /**
     * A code anyone can print must not pin a key the system does not vouch for (AS-1).
     * Counter-check (seen red 13.12.2026): confirmByLeaf without the PUBLIC_CHAIN check → red “the question
     * stays open”; HeldPins.rememberPin writing store.rememberPin → red in the next test (“no pin”).
     */
    @Test
    fun `a QR code with only the server key never answers an unknown CA, the user must type`() {
        for (kind in listOf(CertificateUnresolved.Kind.UNKNOWN_CA, CertificateUnresolved.Kind.USER_CA)) {
            question.discard()
            firstContactOnFirstQrLogin(leaf = fpOld, kind = kind)
            val vm = vm()
            vm.qr.loginWithQrToken("https://brick.example.org/", "bim:x", leaf = fpOld)
            assertEquals("$kind: the question stays open", kind, question.open.value?.kind)
            assertTrue("$kind: no pin, nothing held: ${store.log}", store.pins.isEmpty() && store.log.none { it.startsWith("vor:") })
            question.discard()
        }
    }

    @Test
    fun `a pairing that fails after the code answered the first contact leaves no pin`() {
        firstContactOnFirstQrLogin(leaf = fpOld, collect = """{"success":true,"waiting":false,"error":"abgelaufen"}""")
        val vm = vm()
        vm.qr.loginWithQrToken("https://brick.example.org/", "bim:x", leaf = fpOld)
        assertFalse(vm.loginState.value.login.running)
        assertFalse(t.session.state.value.isLoggedIn)
        assertTrue("no pin: ${store.log}", store.pins.isEmpty())
        val forgotten = listOf("vergiss:brick.example.org:443", "vergiss:brick.example.org:443#blatt")
        assertTrue("both held keys forgotten: ${store.log}", store.log.containsAll(forgotten))
    }

    @Test
    fun `a QR code naming a different server key leaves the first contact to the user`() {
        firstContactOnFirstQrLogin(leaf = fpOld)
        val vm = vm()
        vm.qr.loginWithQrToken("https://brick.example.org/", "bim:x", leaf = fp)
        assertNotNull("the question stays open", question.open.value)
        assertTrue(vm.loginState.value.login.running)
        assertTrue("no pin: ${store.log}", store.pins.isEmpty())
        question.discard()
        assertEquals(1, paths.requests.count { it == "POST /api/v2/auth/qr-login" })
    }

    @Test
    fun `after the no to the first contact it stays at one attempt`() {
        firstContactOnFirstQrLogin()
        val vm = vm()
        vm.qr.loginWithQrToken("https://brick.example.org/", "bim:x")
        question.discard()
        assertEquals(1, paths.requests.count { it == "POST /api/v2/auth/qr-login" })
        assertFalse(vm.loginState.value.login.running)
        assertNotNull(vm.loginState.value.login.errorMessage)
        assertFalse(t.session.state.value.isLoggedIn)
    }

    @Test
    fun `a failed QR code leaves no pin`() {
        paths.responses["/api/v2/auth/qr-login"] = """{"success":false,"error":"Ungültiges oder abgelaufenes Token"}"""
        val vm = vm(roots = setOf(fp))
        vm.qr.loginWithQrToken("https://brick.example.org/", "bim:x", fingerprint = fp)
        assertTrue("Response", store.log.any { it.startsWith("vergiss:") })
        assertTrue(paths.requestsTo("qr-login").isNotEmpty())
        assertTrue("Nothing permanent: ${store.log}", store.pins.isEmpty())
        assertEquals("vergiss:brick.example.org:443", store.log.last())
        assertFalse(t.session.state.value.isLoggedIn)
    }

    @Test
    fun `a QR code with a different key never silently replaces the pin`() {
        paths.responses["/api/v2/auth/qr-login"] = """{"success":true,"waiting":true,"pickup":"h","code":"123456","expires_in":300}"""
        paths.responses["/api/v2/auth/qr-login/collect"] = """{"success":true,"waiting":false,"token":"abc","user":{"id":1,"username":"brickfan"}}"""
        store.pins["brick.example.org:443"] = fpOld
        val vm = vm()
        assertEquals("The screen gets the previous one", fpOld, vm.pins.previousPin("brick.example.org", fp))
        assertNull("The same one is no switch", vm.pins.previousPin("https://brick.example.org/", fpOld))

        vm.qr.loginWithQrToken("https://brick.example.org/", "bim:x", fingerprint = fp)
        assertEquals("t${R.string.setup_qr_pin_switch_declined}", vm.loginState.value.login.errorMessage.text)
        assertTrue("Nothing without confirmation: ${store.log}", store.log.isEmpty())
        assertTrue(paths.requestsTo("qr-login").isEmpty())
        assertEquals(fpOld, store.pins["brick.example.org:443"])

        // A tap with a wrongly typed-off value is just as insufficient.
        vm.qr.loginWithQrToken(
            "https://brick.example.org/",
            "bim:x",
            fingerprint = fp,
            pinSwitchInput = "09:09:09:09:09:09:09:09:09:09:09:09:09:09:09:09"
        )
        assertEquals("t${R.string.setup_qr_pin_switch_declined}", vm.loginState.value.login.errorMessage.text)
        assertTrue("Copied wrongly: nothing", paths.requestsTo("qr-login").isEmpty())

        // 16 characters (64 bits) are no longer enough.
        vm.qr.loginWithQrToken(
            "https://brick.example.org/",
            "bim:x",
            fingerprint = fp,
            pinSwitchInput = "07:07:07:07:07:07:07:07"
        )
        assertEquals("t${R.string.setup_qr_pin_switch_declined}", vm.loginState.value.login.errorMessage.text)
        vm.qr.loginWithQrToken(
            "https://brick.example.org/",
            "bim:x",
            fingerprint = fp,
            pinSwitchInput = "07:07:07:07:07:07:07:07:07:07:07:07"
        )
        assertTrue("24 characters (96 bits) neither", paths.requestsTo("qr-login").isEmpty())

        // The last 32 hex characters of the new fingerprint, as typed off from the web app.
        vm.qr.loginWithQrToken(
            "https://brick.example.org/",
            "bim:x",
            fingerprint = fp,
            pinSwitchInput = "07:07:07:07:07:07:07:07:07:07:07:07:07:07:07:07"
        )
        vm.qr.decideQrAccount(true)
        assertTrue("signed in", t.session.state.value.isLoggedIn)
        assertEquals("After confirmation and sign-in the new one applies", fp, store.pins["brick.example.org:443"])
    }

    @Test
    fun `an own key from the QR code applies on the first setup only when typed`() {
        paths.responses["/api/v2/auth/qr-login"] = """{"success":true,"waiting":true,"pickup":"h","code":"123456","expires_in":300}"""
        paths.responses["/api/v2/auth/qr-login/collect"] = """{"success":true,"waiting":false,"token":"abc","user":{"id":1,"username":"brickfan"}}"""
        val vm = vm(roots = setOf(fpOld))
        assertTrue("Own root: type off", vm.pins.mustTypeIn("https://brick.example.org/", fp))
        assertFalse("System root: its chain must be publicly valid anyway", vm.pins.mustTypeIn("https://brick.example.org/", fpOld))
        assertFalse("Without a fingerprint nothing to type off", vm.pins.mustTypeIn("https://brick.example.org/", null))

        vm.qr.loginWithQrToken("https://brick.example.org/", "bim:x", fingerprint = fp)
        assertEquals("t${R.string.setup_qr_pin_type_declined}", vm.loginState.value.login.errorMessage.text)
        assertTrue("A tap is not enough: ${store.log}", store.log.isEmpty())
        assertTrue(paths.requestsTo("qr-login").isEmpty())

        vm.qr.loginWithQrToken(
            "https://brick.example.org/",
            "bim:x",
            fingerprint = fp,
            pinSwitchInput = "09:09:09:09:09:09:09:09:09:09:09:09:09:09:09:09"
        )
        assertTrue("Copied wrongly: nothing", paths.requestsTo("qr-login").isEmpty())

        vm.qr.loginWithQrToken(
            "https://brick.example.org/",
            "bim:x",
            fingerprint = fp,
            pinSwitchInput = "07:07:07:07:07:07:07:07:07:07:07:07:07:07:07:07"
        )
        vm.qr.decideQrAccount(true)
        assertTrue("signed in", t.session.state.value.isLoggedIn)
        assertEquals(fp, store.pins["brick.example.org:443"])
        assertFalse("The confirmed pin applies to the next code without typing off", vm.pins.mustTypeIn("https://brick.example.org/", fp))
    }

    @Test
    fun `a code's keys are a new permanent trust only while the address has no pin`() {
        val vm = vm(roots = setOf(fpOld))
        val url = "https://brick.example.org/"
        assertTrue("a system root from the code: pinned without typing", vm.pins.newTrust(url, fpOld, null))
        assertTrue("only the server key: pinned after the first contact", vm.pins.newTrust(url, null, fp))
        assertFalse("without keys nothing is pinned", vm.pins.newTrust(url, null, null))
        assertFalse("http has no certificate", vm.pins.newTrust("http://brick.example.org/", fpOld, fp))
        store.pins["brick.example.org:443"] = fpOld
        assertFalse("an address already pinned gains no new trust", vm.pins.newTrust(url, fpOld, fp))
    }

    @Test
    fun `a token without expiry only via https`() {
        paths.responses["/api/v2/auth/login"] = """{"success":true,"token":"abc","user":{"id":1,"username":"brickfan"}}"""
        store.url = "http://localhost:3000"
        vm().password.login("brickfan", "geheim")
        assertTrue("http sign-in", paths.requestsTo("/auth/login").size == 1)
        assertTrue(paths.bodyBytes.last(), paths.bodyBytes.last().contains("\"never_expires\":false"))

        store.url = "https://brick.example.org"
        vm().password.login("brickfan", "geheim")
        assertTrue("https sign-in", paths.requestsTo("/auth/login").size == 2)
        assertTrue(paths.bodyBytes.last(), paths.bodyBytes.last().contains("\"never_expires\":true"))
    }

    /**
     * Counter-checks (JUnit locally, each measured red once):
     *   registration-eager      registrationOpen with SharingStarted.Eagerly → red „nothing is asked before …“
     *   registration-one-server servers() replaced by flowOf(Unit) → red „a new address asks anew“
     */
    @Test
    fun `the sign-in screen asks whether registration is open, per server, only while shown`() {
        paths.responses["/api/v2/auth/registration-status"] = """{"enabled":true}"""
        t.session.loginChanged(paths.server.url("/").toString(), loggedIn = false)
        val vm = vm()
        assertNull("nothing is asked before the screen observes", vm.registrationOpen.value)
        val shown = CoroutineScope(Dispatchers.Main).launch { vm.registrationOpen.collect {} }
        assertEquals(true, vm.registrationOpen.value)
        paths.responses["/api/v2/auth/registration-status"] = """{"enabled":false}"""
        t.session.loginChanged(paths.server.url("/zweiter/").toString(), loggedIn = false)
        assertEquals("a new address asks anew", false, vm.registrationOpen.value)
        shown.cancel()
    }

    @Test
    fun `an http address is not saved, one without a scheme as https`() {
        t.session.loggedIn(admin = false)
        val vm = vm()
        assertFalse(vm.saveServerUrl("http://nas:3000"))
        assertTrue(vm.saveServerUrl("brick.example.org"))
        assertTrue("stored", store.log.any { it.startsWith("url:") })
        assertEquals(
            "The rejected address does not sign out and lands nowhere",
            listOf("abmelden", "url:https://brick.example.org"),
            store.log.toList()
        )
    }

    @Test
    fun `a QR code with an http address is not taken over and says why`() {
        paths.responses["/api/v2/auth/qr-login"] = """{"success":true,"waiting":true,"pickup":"h","code":"123456","expires_in":300}"""
        paths.responses["/api/v2/auth/qr-login/collect"] = """{"success":true,"waiting":false,"token":"abc","user":{"id":1,"username":"brickfan"}}"""
        val vm = vm()
        vm.qr.loginWithQrToken("http://nas:3000", "bim:x")
        assertEquals("t${R.string.setup_qr_plaintext_declined}", vm.loginState.value.login.errorMessage.text)
        assertTrue("Nothing saved: ${store.log}", store.log.isEmpty())
        assertTrue("The code did not go out", paths.requestsTo("qr-login").isEmpty())
        assertFalse(t.session.state.value.isLoggedIn)
    }

    @Test
    fun `Next saves only an address where a BrickInventory Manager answers, asked as pairing target`() {
        val vm = vm()
        vm.checkServerUrl("brick.example.org")
        assertEquals("the test server answers 404", SetupCheck.NotBrickInventory, vm.loginState.value.setup)
        assertEquals("asked as pairing target, nothing saved", listOf("ziel:https://brick.example.org", "ziel:null"), store.log.toList())

        paths.responses["/api/v2/startup-status"] = """{"ready":true,"step_parts":[],"progress":0,"total":0,"sub":null}"""
        vm.checkServerUrl("brick.example.org")
        assertEquals(SetupCheck.Saved, vm.loginState.value.setup)
        assertEquals("url:https://brick.example.org", store.log.last { it.startsWith("url:") })
        vm.setupSeen()
        assertEquals(SetupCheck.Idle, vm.loginState.value.setup)
    }

    @Test
    fun `a cancelled check saves nothing and leaves the next one its address`() {
        paths.responses["/api/v2/startup-status"] = """{"ready":true,"step_parts":[],"progress":0,"total":0,"sub":null}"""
        paths.missing += "/api/v2/startup-status"
        val vm = vm()
        vm.checkServerUrl("brick.typo.org")
        assertEquals(SetupCheck.Running, vm.loginState.value.setup)
        vm.cancelCheck()
        assertEquals("the page is free again at once", SetupCheck.Idle, vm.loginState.value.setup)
        vm.checkServerUrl("brick.example.org")
        paths.release()
        assertEquals(SetupCheck.Saved, vm.loginState.value.setup)
        assertEquals(listOf("url:https://brick.example.org"), store.log.filter { it.startsWith("url:") })
        assertEquals(
            "each check takes back its own address before the next one sets it",
            listOf("ziel:https://brick.typo.org", "ziel:null", "ziel:https://brick.example.org", "ziel:null"),
            store.log.filter { it.startsWith("ziel:") }
        )
    }

    @Test
    fun `an unreachable address can be saved anyway, once the user saw it`() {
        paths.priority = { _, path -> if (path.startsWith("/api/v2/startup-status")) throw ConnectException("kein Netz") else null }
        val vm = vm()
        vm.checkServerUrl("brick.example.org")
        // Retrofit rethrows a transport error via Dispatchers.Default: the answer arrives off the test clock.
        val until = System.currentTimeMillis() + 5_000
        while (vm.loginState.value.setup == SetupCheck.Running && System.currentTimeMillis() < until) Thread.sleep(10)
        assertEquals("a typo or no network: not a server problem", SetupCheck.NotFound, vm.loginState.value.setup)
        assertFalse("nothing saved yet", store.log.any { it.startsWith("url:") })
        assertTrue(vm.saveServerUrl("brick.example.org"))
        assertEquals(SetupCheck.Saved, vm.loginState.value.setup)
        assertTrue(store.log.contains("url:https://brick.example.org"))
    }

    @Test
    fun `a 404 at sign-in says that no BrickInventory Manager runs at the address`() {
        val vm = vm()
        vm.password.login("brickfan", "geheim")
        assertEquals("t${R.string.setup_not_brickinventory}", vm.loginState.value.login.errorMessage.text)
    }

    @Test
    fun `a different server signs out before the new address`() {
        t.session.loggedIn(admin = false)
        val vm = vm()
        vm.saveServerUrl("https://anderer.example:8443")
        assertTrue("stored", store.log.any { it.startsWith("url:") })
        assertEquals(listOf("abmelden", "url:https://anderer.example:8443"), store.log.take(2))
    }

    @Test
    fun `the same server with a slash does not sign out`() {
        t.session.loggedIn(admin = false)
        val vm = vm()
        vm.saveServerUrl("https://SERVER/")
        assertTrue("stored", store.log.any { it.startsWith("url:") })
        assertFalse(store.log.contains("abmelden"))
    }

    /**
     * Previously the scan signed out of the previous server right away; a rejected or
     * expired code then left no sign-in at all. Now the app pairs
     * alongside and leaves the previous server only after the yes to the account.
     */
    @Test
    fun `a QR code for a different server signs out only after the yes to the account`() {
        paths.responses["/api/v2/auth/qr-login"] = """{"success":true,"waiting":true,"pickup":"h","code":"123456","expires_in":300}"""
        paths.responses["/api/v2/auth/qr-login/collect"] = """{"success":true,"waiting":false,"token":"neu","user":{"id":2,"username":"anna"}}"""
        t.session.loggedIn(admin = false)
        val vm = vm()
        vm.qr.loginWithQrToken("https://neu.example", "einmalig")
        assertEquals("https://neu.example", vm.loginState.value.qrAccount?.server)
        assertEquals("Before the yes only the pairing target", listOf("ziel:https://neu.example"), store.log.toList())
        assertTrue(t.session.state.value.isLoggedIn)

        vm.qr.decideQrAccount(true)
        val p = store.log.toList()
        assertEquals(
            "First end the pairing, then sign out, then the new address: $p",
            listOf("ziel:https://neu.example", "ziel:null", "abmelden", "url:https://neu.example"),
            p.take(4)
        )
        assertTrue("The address before the new token: $p", p.indexOf("url:https://neu.example") < p.indexOf("token:neu"))
    }

    @Test
    fun `a no to the account of another server leaves the previous sign-in`() {
        paths.responses["/api/v2/auth/qr-login"] = """{"success":true,"waiting":true,"pickup":"h","code":"123456","expires_in":300}"""
        paths.responses["/api/v2/auth/qr-login/collect"] = previewResponse
        paths.responses["/api/v2/auth/qr-login/discard"] = """{"success":true}"""
        t.session.loggedIn(admin = false)
        val vm = vm()
        vm.qr.loginWithQrToken("https://neu.example", "einmalig")
        vm.qr.decideQrAccount(false)
        assertEquals(
            "Not signed out, no new address, no token",
            listOf("ziel:https://neu.example", "ziel:null"),
            store.log.toList()
        )
        assertEquals("https://server", store.url)
        assertTrue(t.session.state.value.isLoggedIn)
        assertFalse(vm.loginState.value.login.running)
    }

    @Test
    fun `if pairing with another server fails, the error is shown and the sign-in stays`() {
        paths.responses["/api/v2/auth/qr-login"] = """{"success":false,"error":"Code abgelaufen","code":"qr_abgelaufen"}"""
        paths.codes["/api/v2/auth/qr-login"] = 410
        t.session.loggedIn(admin = false)
        val vm = vm()
        vm.qr.loginWithQrToken("https://neu.example", "einmalig")
        assertEquals("Error of the server", "Code abgelaufen", vm.loginState.value.login.errorMessage.text)
        assertEquals(listOf("ziel:https://neu.example", "ziel:null"), store.log.toList())
        assertTrue(t.session.state.value.isLoggedIn)
    }

    private val previewResponse = """{"success":true,"waiting":false,"preview":true,"username":"brickfan"}"""

    @Test
    fun `a QR sign-in shows account and server and takes over the token only after the yes`() {
        paths.responses["/api/v2/auth/qr-login"] = """{"success":true,"waiting":true,"pickup":"h","code":"123456","expires_in":300}"""
        paths.responses["/api/v2/auth/qr-login/collect"] = previewResponse
        val vm = vm()
        vm.qr.loginWithQrToken("https://brick.example.org/", "bim:x")
        assertEquals(QrAccount("brickfan", "https://brick.example.org"), vm.loginState.value.qrAccount)
        assertTrue("No token before the yes: ${store.log}", store.log.none { it.startsWith("token:") })
        assertFalse(t.session.state.value.isLoggedIn)
        assertTrue(paths.bodyBytes.last(), "\"preview\":true" in paths.bodyBytes.last())

        paths.responses["/api/v2/auth/qr-login/collect"] =
            """{"success":true,"waiting":false,"token":"abc","username":"brickfan","user":{"id":1,"username":"brickfan"}}"""
        vm.qr.decideQrAccount(true)
        assertTrue(paths.bodyBytes.last(), "\"preview\":false" in paths.bodyBytes.last())
        assertTrue("signed in", t.session.state.value.isLoggedIn)
        assertTrue(store.log.toString(), store.log.containsAll(listOf("token:abc", "name:brickfan")))
        assertNull(vm.loginState.value.qrAccount)
        assertFalse(vm.loginState.value.login.running)
    }

    @Test
    fun `a no to the shown account discards the pairing and leaves nothing behind`() {
        paths.responses["/api/v2/auth/qr-login"] = """{"success":true,"waiting":true,"pickup":"h","code":"123456","expires_in":300}"""
        paths.responses["/api/v2/auth/qr-login/collect"] = previewResponse
        paths.responses["/api/v2/auth/qr-login/discard"] = """{"success":true}"""
        val vm = vm(roots = setOf(fp))
        vm.qr.loginWithQrToken("https://brick.example.org/", "bim:x", fingerprint = fp)
        assertEquals("brickfan", vm.loginState.value.qrAccount?.user)
        vm.qr.decideQrAccount(false)
        assertEquals(1, paths.requestsTo("qr-login/discard").size)
        assertEquals("""{"pickup":"h"}""", paths.bodyBytes.last())
        assertEquals("Only the preview was fetched", 1, paths.requestsTo("qr-login/collect").size)
        assertTrue(
            "No token, no pin, no address: ${store.log}",
            store.log.none { it.startsWith("token:") || it.startsWith("pin:") || it.startsWith("url:") }
        )
        assertEquals("vergiss:brick.example.org:443", store.log.last())
        assertFalse(t.session.state.value.isLoggedIn)
        assertNull(vm.loginState.value.qrAccount)
        assertFalse(vm.loginState.value.login.running)
    }

    /** Records which options arrived, and answers with [outcome]. */
    private class FakePasskey(val outcome: PasskeyResult) : PasskeyQuery {
        val options = mutableListOf<String>()
        override suspend fun fetch(optionsJson: String): PasskeyResult {
            options += optionsJson
            return outcome
        }
    }

    private val passkeyResponse = PasskeyResult.Response("""{"id":"pk1","response":{"clientDataJSON":"cd"}}""")
    private val optionsBody = """{"success":true,"options":{"challenge":"ch-123","rpId":"brick.example.org"}}"""

    @Test
    fun `signing in with a passkey stores the token like the password`() {
        paths.responses["/api/v2/auth/passkey/login/options"] = optionsBody
        paths.responses["/api/v2/auth/passkey/login"] = """{"success":true,"token":"pk-token","user":{"id":1,"username":"brickfan","is_admin":true},
            "token_info":{"scope":"voll","never_expires":true}}"""
        store.url = "https://brick.example.org"
        val fake = FakePasskey(passkeyResponse)
        val vm = vm()
        vm.setFullAccess(true)
        vm.password.loginPasskey(fake)
        assertTrue("signed in", t.session.state.value.isLoggedIn)
        assertEquals(listOf("filter-leer", "token:pk-token", "name:brickfan"), store.log)
        assertTrue(fake.options.single(), "\"challenge\":\"ch-123\"" in fake.options.single())
        val body = paths.bodyBytes[paths.requests.indexOf("POST /api/v2/auth/passkey/login")]
        assertTrue(body, "\"with_token\":true" in body && "\"id\":\"pk1\"" in body && "\"scope\":\"voll\"" in body)
        assertTrue(body, "\"never_expires\":true" in body)
        assertTrue(paths.bodyBytes.first(), "\"purpose\":\"login\"" in paths.bodyBytes.first())
        assertTrue(t.session.state.value.isAdmin)
    }

    @Test
    fun `an aborted passkey dialog sends nothing and reports no error`() {
        paths.responses["/api/v2/auth/passkey/login/options"] = optionsBody
        store.url = "https://brick.example.org"
        val vm = vm()
        vm.password.loginPasskey(FakePasskey(PasskeyResult.Cancelled))
        assertTrue("Options fetched", paths.requestsTo("options").isNotEmpty() && !vm.loginState.value.login.running)
        assertNull(vm.loginState.value.login.errorMessage)
        assertTrue(paths.requests.toString(), paths.requests.none { it == "POST /api/v2/auth/passkey/login" })
        assertFalse(t.session.state.value.isLoggedIn)
    }

    @Test
    fun `without a passkey on the device or without a domain the sign-in says why`() {
        paths.responses["/api/v2/auth/passkey/login/options"] = optionsBody
        store.url = "https://brick.example.org"
        val vm = vm()
        vm.password.loginPasskey(FakePasskey(PasskeyResult.NoPasskey))
        assertTrue("Satz", vm.loginState.value.login.errorMessage != null)
        assertEquals("t${R.string.login_passkey_none}", vm.loginState.value.login.errorMessage.text)

        paths.responses["/api/v2/auth/passkey/login/options"] = """{"success":false,"error":"Passkeys brauchen eine Domain"}"""
        paths.codes["/api/v2/auth/passkey/login/options"] = 503
        val fake = FakePasskey(passkeyResponse)
        vm.password.loginPasskey(fake)
        // The server's sentence, from the error layer as with the password.
        assertTrue("Error of the server", vm.loginState.value.login.errorMessage.text == "Passkeys brauchen eine Domain")
        assertTrue("Without options the Credential Manager is not asked", fake.options.isEmpty())
    }

    @Test
    fun `a passkey Android refuses names Android's reason, a security error points to the server`() {
        paths.responses["/api/v2/auth/passkey/login/options"] = optionsBody
        store.url = "https://brick.example.org"
        val vm = vm()
        vm.password.loginPasskey(FakePasskey(PasskeyResult.Failure("TYPE_SECURITY_ERROR: The incoming request cannot be validated")))
        val domain = vm.loginState.value.login.errorMessage as? Message.Resource
        assertEquals(R.string.login_passkey_error_domain, domain?.id)
        assertEquals(listOf("TYPE_SECURITY_ERROR: The incoming request cannot be validated"), domain?.values)
        vm.password.loginPasskey(FakePasskey(PasskeyResult.Failure("TYPE_UNKNOWN: provider crashed")))
        val other = vm.loginState.value.login.errorMessage as? Message.Resource
        assertEquals(R.string.login_passkey_error_reason, other?.id)
        assertEquals(listOf("TYPE_UNKNOWN: provider crashed"), other?.values)
        assertTrue(paths.requests.toString(), paths.requests.none { it == "POST /api/v2/auth/passkey/login" })
    }

    @Test
    fun `the second factor takes the passkey if the server offers it, with name and password`() {
        paths.responses["/api/v2/auth/login"] = """{"success":false,"second_factor":true,"passkey":true,"error":"Code fehlt"}"""
        paths.codes["/api/v2/auth/login"] = 401
        paths.responses["/api/v2/auth/passkey/login/options"] = optionsBody
        store.url = "https://brick.example.org"
        val vm = vm()
        vm.password.login("brickfan", "geheim")
        assertTrue("Codefeld", vm.loginState.value.codeNeeded)
        assertTrue("The server offers the passkey", vm.loginState.value.passkeyInsteadOfCode)

        paths.codes.remove("/api/v2/auth/login")
        paths.responses["/api/v2/auth/login"] = """{"success":true,"token":"abc","user":{"id":1,"username":"brickfan"}}"""
        vm.password.passkeyInsteadOfCode("brickfan", "geheim", FakePasskey(passkeyResponse))
        assertTrue("signed in", t.session.state.value.isLoggedIn)
        val options = paths.bodyBytes[paths.requests.indexOf("POST /api/v2/auth/passkey/login/options")]
        assertTrue(options, "\"purpose\":\"second_factor\"" in options)
        val body = paths.bodyBytes[paths.requests.lastIndexOf("POST /api/v2/auth/login")]
        assertTrue(body, "\"passkey\":{\"id\":\"pk1\"" in body && "\"password\":\"geheim\"" in body && "\"code\"" !in body)
        assertFalse(vm.loginState.value.passkeyInsteadOfCode)
    }

    /** Options with [rpId] (null: without the field) for the address https://brick.example.org. */
    private fun foreignOptions(rpId: String?): FakePasskey {
        val field = rpId?.let { ",\"rpId\":\"$it\"" } ?: ""
        paths.responses["/api/v2/auth/passkey/login/options"] = """{"success":true,"options":{"challenge":"ch-1"$field}}"""
        store.url = "https://brick.example.org"
        return FakePasskey(passkeyResponse)
    }

    @Test
    fun `options for a foreign domain never go to the Credential Manager`() {
        for (foreign in listOf("opfer.example", "example.org", "evil.brick.example.org", "BRICK.EXAMPLE.ORG")) {
            val fake = foreignOptions(foreign)
            val vm = vm()
            vm.password.loginPasskey(fake)
            assertTrue("rejected $foreign", vm.loginState.value.login.errorMessage != null)
            assertEquals(foreign, R.string.login_passkey_rpid_foreign, (vm.loginState.value.login.errorMessage as Message.Resource).id)
            assertTrue("$foreign reached the Credential Manager", fake.options.isEmpty())
            assertFalse(vm.loginState.value.login.running)
        }
        assertTrue(paths.requests.toString(), paths.requests.none { it == "POST /api/v2/auth/passkey/login" })
        assertFalse(t.session.state.value.isLoggedIn)
    }

    @Test
    fun `options without rpId never go to the Credential Manager, not even for the second factor`() {
        val fake = foreignOptions(null)
        val vm = vm()
        vm.password.loginPasskey(fake)
        assertTrue("rejected", vm.loginState.value.login.errorMessage != null)
        assertEquals("t${R.string.login_passkey_rpid_missing}", vm.loginState.value.login.errorMessage.text)

        val second = foreignOptions("opfer.example")
        vm.password.passkeyInsteadOfCode("brickfan", "geheim", second)
        assertTrue("rejected", (vm.loginState.value.login.errorMessage as? Message.Resource)?.id == R.string.login_passkey_rpid_foreign)
        assertTrue(fake.options.isEmpty() && second.options.isEmpty())
        assertTrue(paths.requests.toString(), paths.requests.none { it.startsWith("POST /api/v2/auth/login") })
    }

    @Test
    fun `if the address changes during the passkey dialog, the response goes nowhere`() {
        foreignOptions("brick.example.org")
        val switch = PasskeyQuery {
            store.url = "https://anders.example"
            passkeyResponse
        }
        val vm = vm()
        vm.password.loginPasskey(switch)
        assertTrue("rejected", vm.loginState.value.login.errorMessage != null)
        assertEquals("t${R.string.login_passkey_error}", vm.loginState.value.login.errorMessage.text)
        assertTrue(paths.requests.toString(), paths.requests.none { it == "POST /api/v2/auth/passkey/login" })
    }
}

/** What a recreated ViewModel finds after a process death: only the values saved in the handle. */
private fun SavedStateHandle.afterProcessDeath() = SavedStateHandle(keys().associateWith { get<Any?>(it) })
