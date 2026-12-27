package ch.brickinventoryapp.management

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.data.message.MessageQueue
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.datacollection.account.testing.testManagementRepository
import ch.brickinventoryapp.dataremote.testing.BrickApiService
import ch.brickinventoryapp.dataremote.testing.completingConverter
import ch.brickinventoryapp.management.ui.viewmodel.MonitoringViewModel
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.uistate.dataOrNull
import ch.brickinventoryapp.uistate.errorMessage
import ch.brickinventoryapp.uistate.loading
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Before
import org.junit.Test
import retrofit2.Retrofit
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * The monitoring ViewModel against a MockWebServer: anticipated states with
 * a rollback on failure, the poll clock, theme and log. MockWebServer delivers in
 * order, independent of the path; each test lays down as many answers as the
 * ViewModel makes fetches.
 *
 * Counter-checks: in loadJobs() `accessRevoked` not
 * set → red “a 403 only_admins ends the polling …”;
 * patch monitoring-interval-endless (holdCurrent() with `while (true)`)
 * → red “the clock polls jobs and background …” (runs until the time limit).
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   monitoring-revocation-ignored  a 403 only_admins does not set the access-revoked flag
 *       → red “a 403 only_admins ends the polling, another error does not”
 */
class MonitoringViewModelBehaviorTest {

    private lateinit var server: MockWebServer
    private lateinit var cacheDir: File
    private lateinit var vm: MonitoringViewModel

    private fun response(body: String, code: Int = 200) =
        MockResponse().setResponseCode(code)
            .setHeader("Content-Type", "application/json").setBody(body)

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        cacheDir = File(System.getProperty("java.io.tmpdir"), "bim-mon-${System.nanoTime()}")
        cacheDir.mkdirs()

        val client = OkHttpClient.Builder()
            .readTimeout(2, TimeUnit.SECONDS).connectTimeout(2, TimeUnit.SECONDS).build()
        // The app's JSON configuration, with the test's missing required fields filled in.
        val api = Retrofit.Builder()
            .baseUrl(server.url("/"))
            .client(client)
            .addConverterFactory(completingConverter())
            .build()
            .create(BrickApiService::class.java)
        vm = MonitoringViewModel(testManagementRepository(api), testAccountRepository(api), MessageQueue(), SavedStateHandle())
    }

    @After
    fun tearDown() {
        server.shutdown()
        cacheDir.deleteRecursively()
    }

    @Test
    fun `a 403 only_admins ends the polling, another error does not`() = runTest {
        server.enqueue(response("""{"success":false,"error":"Serverfehler"}""", 500))
        vm.loadJobs()
        assert(!vm.current.value.accessRevoked) { "a 500 is no withdrawal of rights" }
        server.enqueue(response("""{"success":false,"code":"admins_only","error":"Nur für Admins"}""", 403))
        vm.loadJobs()
        assert(vm.current.value.accessRevoked) { "after nur_admins the loop should end" }
        server.enqueue(response("""{"success":true,"jobs":{}}"""))
        vm.loadJobs()
        assert(vm.current.value.accessRevoked) { "the withdrawal stays until the page is left" }
    }

    @Test
    fun `the tick polls jobs and background until access is revoked`() = runTest {
        server.enqueue(response("""{"success":true,"jobs":{}}"""))
        server.enqueue(response("""{"success":false,"error":"weg"}""", 404))
        server.enqueue(response("""{"success":false,"code":"admins_only","error":"Nur für Admins"}""", 403))
        server.enqueue(response("""{"success":false,"code":"admins_only","error":"Nur für Admins"}""", 403))
        vm.holdCurrent()
        assert(vm.current.value.accessRevoked) { "the loop only ends with the withdrawal" }
        assert(server.requestCount == 4) { "two ticks of two fetches each expected, were ${server.requestCount}" }
    }

    // ── Die Warteschlange ────────────────────────────────────────────────────

    @Test
    fun `a deleted entry disappears immediately and stays gone if the server agrees`() = runTest {
        server.enqueue(
            response(
                """{"success":true,"count":2,"entries":[
            {"set_number":"75192","attempts":1},{"set_number":"10294","attempts":3}]}"""
            )
        )
        vm.queue.load()
        assert(vm.current.value.queue.dataOrNull()?.size == 2) { "precondition: two entries expected" }

        // Only ONE answer: on success it is deliberately NOT reloaded — the
        // anticipated state is then already the correct one, and a second
        // fetch per deletion would be pure load.
        server.enqueue(response("""{"success":true}"""))
        val ok = vm.queue.removeEntry("75192") is Outcome.Success

        assert(ok) { "the server agreed, the result should be true" }
        assert(server.requestCount == 2) {
            "Expected: load + delete. There were ${server.requestCount} fetches — " +
                "is it reloaded needlessly on success?"
        }
        assert(vm.current.value.queue.dataOrNull()?.map { it.setNumber } == listOf("10294")) {
            "after deleting it shows: ${vm.current.value.queue.dataOrNull()?.map { it.setNumber }}"
        }
    }

    @Test
    fun `if deleting fails, the list is RESTORED`() = runTest {
        server.enqueue(
            response(
                """{"success":true,"count":2,"entries":[
            {"set_number":"75192","attempts":1},{"set_number":"10294","attempts":3}]}"""
            )
        )
        vm.queue.load()

        // The delete attempt fails. After that the ViewModel asks again — and
        // gets both entries back, because nothing was deleted.
        server.enqueue(response("""{"error":"kaputt"}""", 500))
        server.enqueue(
            response(
                """{"success":true,"count":2,"entries":[
            {"set_number":"75192","attempts":1},{"set_number":"10294","attempts":3}]}"""
            )
        )
        val ok = vm.queue.removeEntry("75192") is Outcome.Success

        assert(!ok) { "a 500 must not come back as success" }
        // THIS is the proof: the anticipated state was rolled back.
        assert(vm.current.value.queue.dataOrNull()?.map { it.setNumber } == listOf("75192", "10294")) {
            "The entry stays gone although the server refused: " +
                "${vm.current.value.queue.dataOrNull()?.map { it.setNumber }}"
        }
    }

    @Test
    fun `after the failure it RELOADS, it does not write back the old copy`() = runTest {
        server.enqueue(response("""{"success":true,"count":1,"entries":[{"set_number":"75192","attempts":1}]}"""))
        vm.queue.load()

        // Failure — and in the meantime a DIFFERENT entry has been
        // added on the server. A written-back copy would not show it.
        server.enqueue(response("""{"error":"kaputt"}""", 500))
        server.enqueue(
            response(
                """{"success":true,"count":2,"entries":[
            {"set_number":"75192","attempts":1},{"set_number":"42100","attempts":1}]}"""
            )
        )
        vm.queue.removeEntry("75192")

        assert(vm.current.value.queue.dataOrNull()?.map { it.setNumber } == listOf("75192", "42100")) {
            "The entry added in the meantime is missing — an " +
                "old copy was written back instead of reloaded: " +
                "${vm.current.value.queue.dataOrNull()?.map { it.setNumber }}"
        }
    }

    // ── The default theme ───────────────────────────────────────────────
    //
    // Counter-checks (measured 30.10.2026):
    //   A  loadDesignDefault() takes r.data.theme instead of the default → red “the
    //      selection shows the default, not the own theme”
    //   B  setDesign() does not take over the value → red “a set theme
    //      is immediately the default …”

    @Test
    fun `the selection shows the default, not the own design`() = runTest {
        server.enqueue(response("""{"success":true,"theme":"werkbank","preset":"noppe","own":"werkbank"}"""))
        vm.defaults.loadDesignDefault()
        assert(vm.current.value.defaultDesign == Design.STUD) { "shows: ${vm.current.value.defaultDesign}" }
        assert(server.takeRequest().path == "/api/v2/settings/theme")
    }

    @Test
    fun `a set design is immediately the default, a rejected one is not`() = runTest {
        server.enqueue(response("""{"success":true,"theme":"noppe","preset":"noppe"}"""))
        vm.defaults.loadDesignDefault()
        server.enqueue(response("""{"success":true}"""))
        assert(vm.defaults.setDesign(Design.BRICK) is Outcome.Success)
        assert(vm.current.value.defaultDesign == Design.BRICK) { "shows: ${vm.current.value.defaultDesign}" }
        server.enqueue(response("""{"error":"kaputt"}""", 500))
        assert(vm.defaults.setDesign(Design.GLOSSY) is Outcome.Failure)
        assert(vm.current.value.defaultDesign == Design.BRICK) { "shows: ${vm.current.value.defaultDesign}" }
    }

    // ── Der Vorgabe-Zustand ──────────────────────────────────────────────────

    @Test
    fun `the default state switches immediately and stays if the server agrees`() = runTest {
        server.enqueue(response("""{"success":true}"""))
        val ok = vm.defaults.setDefaultState(Condition.USED) is Outcome.Success
        assert(ok)
        assert(vm.current.value.defaultState == Condition.USED) { "shows: ${vm.current.value.defaultState}" }
    }

    @Test
    fun `if setting fails, the default state falls BACK`() = runTest {
        val before = vm.current.value.defaultState
        server.enqueue(response("""{"error":"kaputt"}""", 500))
        val ok = vm.defaults.setDefaultState(Condition.USED) is Outcome.Success

        assert(!ok) { "a 500 must not come back as success" }
        assert(vm.current.value.defaultState == before) {
            "The UI permanently claims '${vm.current.value.defaultState}', " +
                "although nothing was ever saved"
        }
    }

    // ── Loading ────────────────────────────────────────────────────────────────

    @Test
    fun `an error when fetching jobs does NOT delete the jobs already shown`() = runTest {
        server.enqueue(response("""{"success":true,"jobs":{"priceJob":{"status":"idle","label":"Preise"}}}"""))
        vm.loadJobs()
        assert(vm.current.value.jobs.keys == setOf("priceJob")) { "precondition: one job expected" }

        server.enqueue(response("""{"error":"kaputt"}""", 500))
        vm.loadJobs()

        assert(vm.current.value.jobs.keys == setOf("priceJob")) {
            "A single failed fetch emptied the display — the " +
                "page asks every five seconds, that flickered on every dropout"
        }
        assert(!vm.current.value.updated) {
            "the spinner stays after an error"
        }
    }

    @Test
    fun `loadCacheAndLimits fills all four fields from four fetches`() = runTest {
        server.enqueue(response("""{"success":true,"prices":7,"price_stale":1,"subsets":2,"catalog":3}"""))
        server.enqueue(response("""{"success":true,"limits":{"rebrickable":100,"bricklink":200,"brickset":300}}"""))
        server.enqueue(response("""{"success":true,"ttl":"48"}"""))
        server.enqueue(response("""{"success":true,"condition":"U"}"""))

        vm.settings.load()

        val s = vm.current.value
        assert(s.cacheStats?.prices == 7) { "cache figures missing: ${s.cacheStats}" }
        assert(s.apiLimits?.brickset == 300) { "limits missing: ${s.apiLimits}" }
        assert(s.cacheTtl == "48") { "cache duration shows ${s.cacheTtl}" }
        assert(s.defaultState == Condition.USED) { "default state shows ${s.defaultState}" }
        assert(server.requestCount == 4) {
            "four fetches were expected, there were ${server.requestCount}"
        }
    }

    // ── The server log (moved here from MainViewModel) ────────────
    //
    // Counter-check: in loadLog() the error branch without `fetch =
    // ladefehler(r)` → “an error in the log ends the loading" red.

    @Test
    fun `the log comes with the chosen period`() = runTest {
        server.enqueue(
            response("""{"success":true,"logs":[{"id":1,"level":"warn","message":"Probe","logged_at":"2026-10-27T10:00:00Z"}]}""")
        )
        vm.loadLog(30)
        val v = vm.managementState.value
        assert(v.log.size == 1 && v.log[0].message == "Probe") { "log: ${v.log}" }
        assert(v.logMinutes == 30 && !v.fetch.loading)
        assert(server.takeRequest().path?.contains("30") == true) { "the period did not go along" }
    }

    @Test
    fun `an error in the log ends the loading`() = runTest {
        server.enqueue(response("""{"error":"kaputt"}""", 500))
        vm.loadLog(15)
        val v = vm.managementState.value
        assert(!v.fetch.loading) { "the spinner stays after an error" }
        assert(v.fetch.errorMessage != null) { "the error is not shown" }
    }
}
