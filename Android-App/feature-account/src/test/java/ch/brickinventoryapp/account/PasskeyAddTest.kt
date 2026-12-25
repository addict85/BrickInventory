package ch.brickinventoryapp.account

import ch.brickinventoryapp.account.ui.viewmodel.PasskeyCreate
import ch.brickinventoryapp.account.ui.viewmodel.PasskeysViewModel
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.testPasskeyOrigin
import ch.brickinventoryapp.dataremote.testing.text
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.state.testing.shown
import ch.brickinventoryapp.uistate.PasskeyAnswer
import ch.brickinventoryapp.uistate.StepUpKind
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * A new passkey from the app (AU-15): proof first, then the server's options to the system's sheet, then
 * the authenticator's answer back to the server. Against a PathServer; the sheet is a stand-in, the real one
 * (Credential Manager) needs a device with Play services and the server's assetlinks.json.
 *
 * Counter-checks (run locally, each red on its own):
 *   addPasskey() with `asked = false` → red "a new passkey takes the proof first …" (options asked
 *     without a password, no dialog)
 *   the rp.id check left out → red "options for another server …" (the sheet was asked)
 *   registerPasskey() sending the name only (response dropped) → red "a new passkey takes the proof first …"
 *   a cancelled sheet reported as an error → red "a cancelled sheet registers nothing and says nothing"
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PasskeyAddTest {

    private lateinit var paths: PathServer
    private lateinit var t: TestServices
    private val asked = mutableListOf<String>()

    private fun options(rp: String) = """{"success":true,"options":{"challenge":"Y2hhbGxlbmdl",
        "rp":{"id":"$rp","name":"BrickInventory"},"user":{"id":"dTE","name":"anna","displayName":"anna"},
        "pubKeyCredParams":[{"type":"public-key","alg":-7}],
        "authenticatorSelection":{"residentKey":"required","userVerification":"required"}}}"""

    private val credential = """{"id":"Y3JlZA","rawId":"Y3JlZA","type":"public-key",
        "response":{"clientDataJSON":"e30","attestationObject":"o2Nm"}}"""

    private fun sheet(answer: PasskeyAnswer) = PasskeyCreate { json ->
        asked += json
        answer
    }

    private fun vm() = t.track(
        PasskeysViewModel(testAccountRepository(t.api), t.messages, t.session, testPasskeyOrigin())
    ).shown { it.passkeysState }

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        paths = PathServer(
            "/api/v2/auth/passkeys" to """{"success":true,"available":true,"passkeys":[]}""",
            "/api/v2/auth/passkey/register/options" to options("brick.example"),
            "/api/v2/auth/passkey/register" to """{"success":true,"passkey":{"id":5,"name":"Pixel 8"}}""",
        )
        t = TestServices(paths.onTick(), io = Dispatchers.Main)
        t.session.loginChanged("https://brick.example", true)
    }

    @After
    fun tearDown() {
        t.cleanUp()
        Dispatchers.resetMain()
        paths.server.shutdown()
    }

    private fun bodyOf(request: String) = JSONObject(paths.bodyBytes[paths.requests.indexOf(request)])

    @Test
    fun `a new passkey takes the proof first, then goes from the server to the sheet and back`() {
        val vm = vm()
        vm.addPasskey(sheet(PasskeyAnswer.Response(credential)), "Pixel 8")
        assertEquals("the dialog comes first", StepUpKind.PASSWORD, vm.stepUp.value?.kind)
        assertTrue("nothing asked before the proof", paths.requestsTo("/passkey/register").isEmpty())

        vm.stepUpConfirm("Mein-Passwort-1")
        assertEquals("Mein-Passwort-1", bodyOf("POST /api/v2/auth/passkey/register/options").getString("password"))
        assertEquals("the sheet got the server's options", "Y2hhbGxlbmdl", JSONObject(asked.single()).getString("challenge"))
        val register = bodyOf("POST /api/v2/auth/passkey/register")
        assertEquals("Pixel 8", register.getString("name"))
        assertEquals("Y3JlZA", register.getJSONObject("response").getString("id"))
        assertNull("the dialog closes", vm.stepUp.value)
        assertEquals("t${R.string.passkeys_added}(Pixel 8)", t.messages.text)
    }

    @Test
    fun `options for another server never reach the sheet`() {
        paths.responses["/api/v2/auth/passkey/register/options"] = options("evil.example")
        val vm = vm()
        vm.addPasskey(sheet(PasskeyAnswer.Response(credential)), "Pixel 8")
        vm.stepUpConfirm("Mein-Passwort-1")
        assertTrue("the sheet was asked: $asked", asked.isEmpty())
        assertTrue(paths.requestsTo("POST /api/v2/auth/passkey/register ").isEmpty())
        assertEquals("t${R.string.login_passkey_rpid_foreign}(brick.example)", t.messages.text)
    }

    @Test
    fun `a cancelled sheet registers nothing and says nothing`() {
        val vm = vm()
        vm.addPasskey(sheet(PasskeyAnswer.Cancelled), "Pixel 8")
        vm.stepUpConfirm("Mein-Passwort-1")
        assertEquals(1, asked.size)
        assertTrue(paths.requests.none { it.startsWith("POST /api/v2/auth/passkey/register") && !it.contains("options") })
        assertNull(t.messages.text)
        assertNull(vm.stepUp.value)
    }
}
