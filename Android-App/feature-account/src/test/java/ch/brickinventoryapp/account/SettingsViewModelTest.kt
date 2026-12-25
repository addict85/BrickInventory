package ch.brickinventoryapp.account

import ch.brickinventoryapp.account.ui.PendingInvite
import ch.brickinventoryapp.account.ui.viewmodel.HouseholdViewModel
import ch.brickinventoryapp.account.ui.viewmodel.SettingsViewModel
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.datacollection.account.testing.testHouseholdRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.text
import ch.brickinventoryapp.model.domain.AlarmDirection
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.state.testing.shown
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.StepUpKind
import ch.brickinventoryapp.uistate.errorMessage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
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
 * Settings and household, run against a PathServer with no network.
 *
 * Counter-checks (measured on Oct 28, 2026, kotlinc against SettingsViewModel.kt
 * and HouseholdViewModel.kt):
 *   A  the check for > 0 removed from changeAlarmThreshold() → red "eine Schwelle von null geht nicht hinaus"
 *   B  `alertsNew()` removed from alarmLock() → red "ein geänderter Alarm lädt die Übersicht nach"
 *   C  the old name left empty in renameLocation() → red "ein umbenannter Lagerort heisst auch an den Sets in der Ablage neu" ("Kiste" stayed)
 *   D  saveSettings() only pulling the sets along → red "eine andere Währung …"
 *   E  the household accounts not reloaded in accountsChanged() → red "eine eingelöste Einladung lädt Status und Haushaltskonten"
 *   H  the lockout branch removed from redeemError() → red "after too many failed attempts …" ("fehler" came instead of the own sentence)
 *   L  the success message removed from saveUserDefaultCondition() →
 *      red "the default condition reports the saving" (message timed out)
 *
 * Counter-checks (measured 01.12.2026, each alone):
 *   F  the repository dropping the factor's code (`factorCode = null`) → red “with a second
 *      factor its code travels as factor_code …”
 *   G  answerHouseholdInvite() calling the repository without the gate (no proof) →
 *      red “joining a household asks for the proof …” and “… factor_code …” (no dialog)
 *   I  gate.cancel() also sending the step once more → red “cancelling the proof …” and the two
 *      household tests above it
 *   J  checkHouseholdInvite() calling answerHouseholdInvite(true) right away → red “the question
 *      names the inviter …” (no question left open)
 *   K  a refused check still storing a pendingInvite → red “an invalid code stays on the card …”
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   location-renamed-without-old  without the old name the renamed location stays on the sets
 *       → red “a renamed storage location also gets the new name on the sets in the store”
 *   settings-threshold-zero  an alarm threshold of zero goes to the server
 *       → red “a threshold of zero does not go out”
 */
private const val REDEEM = "/api/v2/settings/household/redeem"
private const val CHECK = "/api/v2/settings/household/redeem/check"

@OptIn(ExperimentalCoroutinesApi::class)
class SettingsViewModelTest {

    private lateinit var paths: PathServer
    private lateinit var t: TestServices

    private fun vm() = t.track(
        SettingsViewModel(
            t.area(),
            t.sync,
            testAccountRepository(t.api),
            t.alerts(),
            t.parts()
        )
    ).shown { it.alarmOverview }.shown { it.storageState }

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        paths = PathServer(
            "/api/v2/alerts" to """{"success":true,"alerts":[{"set_number":"75192-1","condition":"N","threshold":500.0}]}""",
            "/api/v2/sets/75192-1/alert" to """{"success":true}""",
            "/api/v2/storage/locations/3" to """{"success":true,"location":{"id":3,"name":"Keller"}}""",
            "/api/v2/storage/locations" to """{"success":true,"locations":[{"id":3,"name":"Keller"}]}""",
            "/api/v2/settings" to """{"success":true}""",
            CHECK to """{"success":true,"inviter":{"id":1,"username":"brickfan"}}""",
            "/api/v2/settings/household/redeem" to """{"success":true,"error":"Verknüpft mit brickfan"}""",
            "/api/v2/settings/household" to """{"success":true,"is_sub":true}""",
            "/api/v2/sets/household-members" to """{"success":true,"members":[{"id":1,"username":"brickfan","is_self":true},{"id":2,"username":"kind"}]}""",
        )
        t = TestServices(paths.onTick(), io = Dispatchers.Main)
    }

    @After
    fun tearDown() {
        t.cleanUp()
        Dispatchers.resetMain()
        paths.server.shutdown()
    }

    @Test
    fun `a threshold of zero does not go out`() {
        val vm = vm()
        vm.changeAlarmThreshold("75192-1", Condition.NEW, AlarmDirection.BELOW, Money.NULL)
        assertEquals("t${R.string.alerts_bad_value}", t.messages.text)
        assertTrue(paths.requestsTo("/sets/75192-1/alert").isEmpty())
    }

    @Test
    fun `a changed alert reloads the overview`() {
        // Observing the overview loads it.
        val vm = vm()
        assertTrue("overview", vm.alarmOverview.value.loaded)
        vm.changeAlarmThreshold("75192-1", Condition.NEW, AlarmDirection.BELOW, Money.from(450.0)!!)
        assertEquals("reloaded", 2, paths.requestsTo("GET /api/v2/alerts").size)
        assertTrue(paths.requestsTo("PUT /api/v2/sets/75192-1/alert").isNotEmpty())
    }

    @Test
    fun `a renamed storage location also gets the new name on the sets in the store`() {
        paths.responses["/api/v2/sets"] = """{"success":true,"total":1,"sets":[{"set_number":"75192-1","storage":"Kiste"}]}"""
        paths.responses["/api/v2/storage/locations"] = """{"success":true,"locations":[{"id":3,"name":"Kiste"}]}"""
        runBlocking { t.sets().refreshSets() }
        val vm = vm()
        assertEquals("Kiste", vm.storageState.value.own.single().name)
        paths.responses["/api/v2/storage/locations"] = """{"success":true,"locations":[{"id":3,"name":"Keller"}]}"""
        vm.renameLocation(3, "Keller")
        assertEquals("the own locations anew", "Keller", vm.storageState.value.own.single().name)
        val stored = runBlocking { t.sets().observeSets().first().list.single() }
        assertEquals("without fetching the stock again", 1, paths.requestsTo("GET /api/v2/sets?").size)
        assertEquals("Keller", stored.storage)
    }

    @Test
    fun `a storage location error without a sentence stays silent`() {
        paths.codes["/api/v2/storage/locations/3"] = 401
        val vm = vm()
        vm.deleteLocation(3)
        assertTrue("Response", paths.requestsTo("DELETE /api/v2/storage/locations/3").isNotEmpty())
        assertNull(t.messages.text)
    }

    @Test
    fun `a different currency applies immediately and the store fetches the stock again`() {
        val vm = vm()
        vm.saveSettings(CurrencyCode.CHF, Condition.USED)
        // Every price changes: the cache refetches sets, parts and figures.
        for (path in listOf("GET /api/v2/sets?", "GET /api/v2/parts?", "GET /api/v2/minifigs?")) {
            assertTrue(path, paths.requestsTo(path).isNotEmpty())
        }
        assertEquals(CurrencyCode.CHF, t.session.state.value.currency)
        assertEquals(Condition.USED, t.session.state.value.priceCondition)
    }

    @Test
    fun `the default condition reports the saving`() {
        paths.responses["/api/v2/settings/user/default-condition"] = """{"success":true}"""
        val vm = vm()
        vm.saveUserDefaultCondition(Condition.USED)
        assertTrue("message", t.messages.text != null)
        assertEquals("t${R.string.vm_settings_saved}", t.messages.text)
        assertTrue(paths.bodyBytes.any { "\"U\"" in it })
    }

    @Test
    fun `a redeemed invitation loads status and household accounts`() {
        val vm = t.track(
            HouseholdViewModel(t.session, t.filter(), t.sync, testHouseholdRepository(t.api), Clock.System)
        ).shown { it.householdState }
        join(vm, " ABC123 ")
        assertTrue("accounts there", t.viewport.accounts.value.householdMembers.size == 2)
        assertTrue("status there", vm.householdState.value.status?.isSub == true)
        assertTrue(redeemBodies().single().contains(""""code":"ABC123""""))
        assertEquals(1, vm.householdState.value.redeemed)
    }

    /** Code checked, question answered with yes: what the card and its question do on "Einladung annehmen". */
    private fun join(vm: HouseholdViewModel, code: String) {
        vm.checkHouseholdInvite(code)
        vm.answerHouseholdInvite(yes = true)
    }

    @Test
    fun `the question names the inviter and nothing links before the yes`() {
        val vm = householdVm()
        vm.checkHouseholdInvite(" ABC123 ")
        assertEquals(PendingInvite("ABC123", "brickfan"), vm.householdState.value.pendingInvite)
        val checked = paths.requests.indices.single { paths.requests[it].endsWith(CHECK) }
        assertTrue(paths.bodyBytes[checked].contains(""""code":"ABC123""""))
        vm.answerHouseholdInvite(yes = false)
        assertNull(vm.householdState.value.pendingInvite)
        assertTrue("linked without a yes", redeemBodies().isEmpty())
        assertNull("no step-up without a yes", vm.stepUp.value)
    }

    @Test
    fun `an invalid code stays on the card and asks nothing`() {
        paths.responses[CHECK] = """{"success":false,"code":"invite_code_expired","error":"Code abgelaufen"}"""
        paths.codes[CHECK] = 409
        val vm = householdVm()
        vm.checkHouseholdInvite("ABC123")
        assertNull(vm.householdState.value.pendingInvite)
        assertEquals("Code abgelaufen", vm.householdState.value.fetch.errorMessage.text)
        vm.answerHouseholdInvite(yes = true)
        assertTrue("linked without a checked code", redeemBodies().isEmpty())
    }

    private fun householdVm() =
        t.track(HouseholdViewModel(t.session, t.filter(), t.sync, testHouseholdRepository(t.api), Clock.System)).shown { it.householdState }

    private fun redeemBodies() = paths.requests.indices.filter {
        paths.requests[it].endsWith(
            "household/redeem"
        )
    }.map { paths.bodyBytes[it] }

    private fun refuseRedeem(code: String, stepUp: String) {
        paths.responses[REDEEM] = """{"success":false,"error":"Bitte bestätigen","code":"$code","step_up":"$stepUp"}"""
        paths.codes[REDEEM] = 400
    }

    private fun acceptRedeem() {
        paths.responses[REDEEM] = """{"success":true}"""
        paths.codes.remove(REDEEM)
    }

    @Test
    fun `joining a household asks for the proof the server names and sends it along`() {
        refuseRedeem("current_password_required", "password")
        val vm = householdVm()
        join(vm, " ABC123 ")
        assertEquals(StepUpKind.PASSWORD, vm.stepUp.value?.kind)
        assertEquals(0, vm.householdState.value.redeemed)
        assertTrue("the refusal belongs in the dialog", vm.householdState.value.fetch !is Load.Failure)
        acceptRedeem()
        vm.gate.confirm("Mein-Passwort-1")
        assertNull("the dialog closes", vm.stepUp.value)
        assertEquals(1, vm.householdState.value.redeemed)
        val proven = redeemBodies().last()
        assertTrue(proven, proven.contains(""""code":"ABC123"""") && proven.contains(""""password":"Mein-Passwort-1""""))
    }

    @Test
    fun `with a second factor its code travels as factor_code, the invitation stays code`() {
        refuseRedeem("second_factor_required", "second_factor")
        val vm = householdVm()
        join(vm, "ABC123")
        assertEquals(StepUpKind.CODE, vm.stepUp.value?.kind)
        acceptRedeem()
        vm.gate.confirm(" 123456 ")
        val proven = redeemBodies().last()
        assertTrue(proven, proven.contains(""""code":"ABC123"""") && proven.contains(""""factor_code":"123456""""))
        assertEquals(1, vm.householdState.value.redeemed)
    }

    @Test
    fun `cancelling the proof links nothing`() {
        refuseRedeem("current_password_required", "password")
        val vm = householdVm()
        join(vm, "ABC123")
        acceptRedeem()
        vm.gate.cancel()
        assertNull(vm.stepUp.value)
        assertEquals(1, redeemBodies().size)
        assertEquals(0, vm.householdState.value.redeemed)
    }

    @Test
    fun `after too many failed attempts the server's sentence comes, without it an own one`() {
        paths.responses["/api/v2/settings/household/redeem"] =
            """{"success":false,"code":"too_many_failed_attempts","error":"Bitte in 5 Min. erneut"}"""
        paths.codes["/api/v2/settings/household/redeem"] = 429
        val vm = t.track(
            HouseholdViewModel(t.session, t.filter(), t.sync, testHouseholdRepository(t.api), Clock.System)
        ).shown { it.householdState }
        join(vm, "ABC123")
        assertTrue("Response", vm.householdState.value.fetch is Load.Failure)
        assertEquals("Bitte in 5 Min. erneut", vm.householdState.value.fetch.errorMessage.text)

        paths.responses["/api/v2/settings/household/redeem"] = """{"success":false}"""
        join(vm, "ABC123")
        assertTrue("second answer", vm.householdState.value.fetch.errorMessage.text == "t${R.string.household_redeem_locked}")
    }
}
