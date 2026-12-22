package ch.brickinventoryapp.account

import ch.brickinventoryapp.account.ui.DesignChoice
import ch.brickinventoryapp.account.ui.viewmodel.AccountDesignViewModel
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.state.session.loadSettings
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.state.testing.shown
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The design applies per account: /settings/theme delivers, with a token, the effective
 * design plus the default, POST /settings/user/theme sets one's own ("" =
 * default). The choice applies right away in the session, and signing out leaves the
 * design standing until the server's default arrives.
 *
 * Counter-checks:
 *   A  `session.setDesign(…)` removed in AccountDesignViewModel.chooseDesign() → red
 *      "die Wahl gilt sofort in der ganzen App" (classic instead of `noppe`)
 *   B  the key "design" instead of "theme" in AccountRepository.setOwnDesign →
 *      red "die Wahl geht an den Server …"
 *   C  `default ?: theme` instead of `default?.let` in designChoice() → red "ein älterer Server ohne Vorgabe zeigt keine Auswahl"
 *   D  appTheme not taken over in Sitzung.loggedOut() → red "Abmelden lässt das Design stehen …"
 *   E  `appTheme = e.appTheme` back in Sitzung.loadSettings() → red "die Einstellungen überschreiben das Design des Kontos nicht" (classic instead of `noppe`)
 *   F  designPage without the refresh on observing → red "the account shows default and own design" (no design)
 */
@OptIn(ExperimentalCoroutinesApi::class)
class DesignPerAccountTest {

    private val paths = PathServer(
        "/api/v2/settings/theme" to """{"success":true,"theme":"brick","preset":"classic","own":"brick"}""",
        "/api/v2/settings/user/theme" to """{"success":true,"theme":"noppe","preset":"classic","own":"noppe"}""",
    )
    private val t = TestServices(paths.onTick(), io = Dispatchers.Main)

    @Before
    fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After
    fun tearDown() {
        t.cleanUp()
        Dispatchers.resetMain()
        paths.server.shutdown()
    }

    /** As the settings page has it: observing loads the design. */
    private fun vm() = t.track(AccountDesignViewModel(testAccountRepository(t.api), t.session)).shown { it.designPage }

    @Test
    fun `the account shows default and own design`() {
        val vm = vm()
        assertTrue("Design", vm.designPage.value.design != null)
        assertEquals(DesignChoice(Design.BRICK, Design.CLASSIC, Design.BRICK), vm.designPage.value.design)
        assertEquals(listOf("GET /api/v2/settings/theme"), paths.requests.toList())
    }

    @Test
    fun `the choice goes to the server and applies immediately in the whole app`() {
        val vm = vm()
        vm.chooseDesign(Design.STUD)
        assertEquals(listOf("GET /api/v2/settings/theme", "POST /api/v2/settings/user/theme"), paths.requests.toList())
        assertEquals("""{"theme":"noppe"}""", paths.bodyBytes.last())
        assertEquals(DesignChoice(Design.STUD, Design.CLASSIC, Design.STUD), vm.designPage.value.design)
        assertEquals(Design.STUD, t.session.state.value.appTheme)

        // Back to the default: empty value, the response names the effective design.
        paths.responses["/api/v2/settings/user/theme"] = """{"success":true,"theme":"classic","preset":"classic","own":null}"""
        vm.chooseDesign(null)
        assertTrue("default", vm.designPage.value.design?.own == null)
        assertEquals("""{"theme":""}""", paths.bodyBytes.last())
        assertEquals(Design.CLASSIC, t.session.state.value.appTheme)
    }

    @Test
    fun `an older server without a default shows no selection`() {
        paths.responses["/api/v2/settings/theme"] = """{"success":true,"theme":"brick"}"""
        val vm = vm()
        assertTrue("Response", paths.requests.isNotEmpty())
        assertNull(vm.designPage.value.design)
    }

    /** /settings names the admin's default in app_theme (`src/settings/settings.ts`), not the account's. */
    @Test
    fun `the settings do not overwrite the account's design`() {
        paths.responses["/api/v2/settings"] = """{"success":true,"settings":{"currency":"CHF","app_theme":"classic"}}"""
        t.session.setDesign(Design.STUD)
        runBlocking { t.session.loadSettings(testAccountRepository(t.api)) }
        assertEquals(CurrencyCode.CHF, t.session.state.value.currency)
        assertEquals(Design.STUD, t.session.state.value.appTheme)
    }

    @Test
    fun `sign-out leaves the design until the default is there`() {
        t.session.setDesign(Design.STUD)
        t.session.loggedIn(admin = false)
        t.session.loggedOut()
        assertEquals(Design.STUD, t.session.state.value.appTheme)
        assertEquals(false, t.session.state.value.isLoggedIn)
    }
}
