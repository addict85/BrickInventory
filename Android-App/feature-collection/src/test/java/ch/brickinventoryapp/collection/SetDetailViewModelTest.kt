package ch.brickinventoryapp.collection

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.collection.ui.viewmodel.SetDetailSources
import ch.brickinventoryapp.collection.ui.viewmodel.SetDetailViewModel
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.testing.testSetItem
import ch.brickinventoryapp.datacollection.account.testing.testHouseholdRepository
import ch.brickinventoryapp.datacollection.testing.testFinancesRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.text
import ch.brickinventoryapp.model.domain.AlertDirection
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.MissingParts
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.model.domain.SetTotals
import ch.brickinventoryapp.model.file.FileReader
import ch.brickinventoryapp.model.file.FileRef
import ch.brickinventoryapp.model.file.Read
import ch.brickinventoryapp.offline.OfflineStore.FollowUp
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.state.testing.shown
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.errorKind
import ch.brickinventoryapp.uistate.errorMessage
import ch.brickinventoryapp.uistate.loading
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The set detail ViewModel, run against a PathServer without network.
 *
 * Counter-checks (measured 28.10.2026, kotlinc against SetDetailViewModel.kt):
 *   A  setNumber not from the SavedStateHandle, but "" → all four red,
 *      first “the set comes from the SavedStateHandle …”
 *   B  in SetsRepositoryImpl.setQuantity `r.quantity ?: quantity` replaced
 *      with `quantity` → red “a changed quantity appears right away, there and in the store” (5 instead of 3)
 *   C  in the init of SetDetailViewModel `firstOrNull { it.setNumber == setNumber }`
 *      replaced with the whole list → red “a changed purchase of a different set loads nothing here”
 *   D  in the price alert input `saved` left empty → red “a saved
 *      price alert is loaded anew”
 *   E  in changeQuantityBy() back to UpdateQuantityRequest(quantity = step)
 *      → red “the slider sends a step …”
 *   F  `init { refresh() }` removed (the screen used to load itself)
 *      → red “the set comes from the SavedStateHandle and everything is loaded on creation”
 *   G  in launch() the cancelling of the running fetch removed
 *      → red “a new fetch cancels the running one of the same section” (2 instead of 1)
 *   H  in loadPrice() and loadHistory() the error discarded again
 *      → red “if price and history fail, the error stands in the state …”
 *   I  (16.12.2026) in uploadInstruction() the type check dropped → red “an instruction that is too large …”
 *      (the Word file goes to the server, its refusal stands instead of the app's own message)
 *
 * Counter-checks (not measured):
 *   M  (26.12.2026) SetDetailSources.missingParts() not collected → red “the count of missing parts is what was typed …”
 *      (1); without `arrived()` → red there in its last line (3)
 *   J  deleteInstruction() calls the server right away again → red “undo brings a removed instruction back …”
 *      (DELETE before undo)
 *   K  withoutInstruction() returns the state unchanged → red “undo brings …” (instruction still listed while marked)
 *   L  the delete lambda of instructionDelete left empty → red “an instruction leaves the server …”
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   set-detail-does-not-load-itself  the set detail loads nothing when shown
 *       → red “the set comes from the SavedStateHandle and everything is loaded on creation”
 *   set-detail-every-set  the set detail reloads on every store change, also for other sets
 *       → red “a changed purchase of another set loads nothing here, one of this set does”
 *   set-detail-fetch-without-cancel  a new fetch of a section lets the running one continue (own launch each)
 *       → red “a new fetch cancels the running one of the same section”
 *   set-detail-price-error-discarded  price and price history silently drop their error
 *       → red “if price and history fail, the error is in the state until a new fetch succeeds”
 *   set-detail-quantity-reports-nothing  the store takes the requested quantity instead of the server one
 *       → red “a changed quantity is shown immediately and in the store”
 */
@OptIn(ExperimentalCoroutinesApi::class)
class SetDetailViewModelTest {

    private val clock = TestCoroutineScheduler()
    private lateinit var paths: PathServer
    private lateinit var t: TestServices

    private val noReader = object : FileReader { override suspend fun read(file: FileRef): Pair<String?, ByteArray>? = null }

    private fun vm(setNumber: String = "75192-1", reader: FileReader = noReader) = t.track(
        SetDetailViewModel(
            t.area(),
            t.sets(),
            SetDetailSources(t.setCatalog(), testFinancesRepository(t.api), testHouseholdRepository(t.api), t.alerts(), t.missingParts),
            t.setFiles(),
            reader,
            SavedStateHandle(mapOf("setNumber" to setNumber))
        )
    ).shown { it.setDetailState }

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher(clock))
        paths = PathServer(
            "/api/v2/sets/75192-1" to """{"success":true,"quantity":3,"set":{"set_number":"75192-1","name":"Falke","quantity":2}}""",
            "/api/v2/sets/75192-1/price" to """{"success":true,"set_number":"75192-1"}""",
            "/api/v2/sets/75192-1/price-history" to """{"success":true,"set_number":"75192-1"}""",
            "/api/v2/sets/75192-1/acquisitions" to """{"success":true,"acquisitions":[{"id":1,"quantity":2}]}""",
            "/api/v2/alerts" to """{"success":true,"alerts":[]}""",
            "/api/v2/sets/75192-1/alert" to """{"success":true,"alert":{"set_number":"75192-1","condition":"N","direction":"below","threshold":450.0}}""",
        )
        t = TestServices(paths.onTick(), io = Dispatchers.Main)
    }

    @After
    fun tearDown() {
        t.cleanUp()
        Dispatchers.resetMain()
        paths.server.shutdown()
    }

    /**
     * After the PUT the server has 3; the reload after the message must deliver the same
     * number, otherwise it overwrites the 3 before the test sees it.
     */
    private fun serverHasThreeAfterwards() {
        paths.responses["/api/v2/sets/75192-1"] =
            """{"success":true,"quantity":3,"set":{"set_number":"75192-1","name":"Falke","quantity":3}}"""
    }

    private fun loaded(vm: SetDetailViewModel) = assertTrue(
        "detail loaded",
        vm.setDetailState.value.setDetail != null && vm.setDetailState.value.acquisitions.isNotEmpty()
    )

    @Test
    fun `the count of missing parts is what was typed, until the server has it`() {
        val detail = "/api/v2/sets/75192-1"
        paths.responses[detail] = """{"success":true,"quantity":1,"set":{"set_number":"75192-1","name":"Falke","quantity":1,"missing_parts":1}}"""
        val missing = "$detail/missing-parts"
        paths.responses[missing] = """{"success":true,"set_number":"75192-1","owned":true,"missing_total":3,"parts":[],"minifigs":[]}"""
        paths.missing += missing
        val vm = vm()
        assertEquals(1, vm.setDetailState.value.setDetail?.missingParts)

        val saving = CoroutineScope(Dispatchers.Main).launch {
            t.missingParts.save("75192-1", MissingParts(mapOf(PartialKey("3001", 4) to 2), mapOf("sw0001" to 1)))
        }
        vm.refresh()
        assertEquals("the server still says 1", 3, vm.setDetailState.value.setDetail?.missingParts)

        paths.responses[detail] = """{"success":true,"quantity":1,"set":{"set_number":"75192-1","name":"Falke","quantity":1,"missing_parts":4}}"""
        paths.release()
        assertTrue(saving.isCompleted)
        assertEquals("once it is there, the server counts", 4, vm.setDetailState.value.setDetail?.missingParts)
    }

    @Test
    fun `the set comes from the SavedStateHandle and everything is loaded on creation`() {
        val vm = vm()
        assertEquals("75192-1", vm.setNumber)
        loaded(vm)
        // The alerts arrive in the store via the account overview, not per set.
        assertTrue(
            "all five fetches",
            listOf(
                "/75192-1/price-history",
                "/75192-1/price?",
                "GET /api/v2/alerts"
            ).all { p ->
                paths.requests.any {
                    p.removeSuffix("?") in it
                }
            }
        )
        assertEquals("Falke", vm.setDetailState.value.setDetail?.name)
    }

    @Test
    fun `a changed quantity is shown immediately and in the store`() {
        runBlocking { t.store.adopt(Slots.SETS, listOf(testSetItem(setNumber = "75192-1", quantity = 1)).map { it.asView() }) }
        val vm = vm()
        loaded(vm)
        serverHasThreeAfterwards()
        // Wanted 5, the server caps it to 3 (someone else's copies cannot
        // be taken away): its number applies, not the client's own assumption.
        vm.setQuantity("75192-1", 5)
        assertTrue("quantity there", vm.setDetailState.value.setDetail?.quantity == 3)
        val stored = runBlocking { t.sets().observeSets().first().list.single() }
        assertEquals("the gallery reads the same number from the store", 3, stored.quantity)
        assertTrue(paths.requestsTo("PUT /api/v2/sets/75192-1").isNotEmpty())
    }

    @Test
    fun `the control sends a step, not a target number`() {
        val vm = vm()
        loaded(vm)
        serverHasThreeAfterwards()
        vm.changeQuantityBy("75192-1", -1)
        assertTrue("PUT sent", paths.requestsTo("PUT /api/v2/sets/75192-1").isNotEmpty())
        val i = paths.requests.indexOfFirst { "PUT /api/v2/sets/75192-1" in it }
        val body = paths.bodyBytes[i]
        assertTrue(body, "\"quantity_delta\":-1" in body)
        assertTrue(body, "\"quantity\":" !in body)
        assertTrue("quantity from the server", vm.setDetailState.value.setDetail?.quantity == 3)
    }

    @Test
    fun `a changed purchase of another set loads nothing here, one of this set does`() {
        runBlocking {
            t.store.adopt(Slots.SETS, listOf(testSetItem(setNumber = "75192-1"), testSetItem(setNumber = "10294-1")).map { it.asView() })
        }
        val vm = vm()
        loaded(vm)
        val before = paths.requestsTo("GET /api/v2/sets/75192-1/acquisitions").size

        // This is how HouseholdRepository writes the server's summary into the store.
        runBlocking {
            t.store.applyChange(
                FollowUp.SetSummary(
                    SetTotals(
                        setNumber = "10294-1",
                        condition = Condition.USED,
                        states = listOf(Condition.USED),
                        used = 1,
                        highestPurchasePrice = null,
                        averagePurchasePrice = null
                    )
                )
            )
        }
        assertEquals(before, paths.requestsTo("GET /api/v2/sets/75192-1/acquisitions").size)

        runBlocking {
            t.store.applyChange(
                FollowUp.SetSummary(
                    SetTotals(
                        setNumber = "75192-1",
                        condition = Condition.USED,
                        states = listOf(Condition.USED),
                        used = 1,
                        highestPurchasePrice = null,
                        averagePurchasePrice = null
                    )
                )
            )
        }
        assertTrue("reloaded", paths.requestsTo("GET /api/v2/sets/75192-1/acquisitions").size > before)
    }

    @Test
    fun `a saved price alert is reloaded`() {
        val vm = vm()
        loaded(vm)
        assertTrue(vm.setDetailState.value.priceAlerts.isEmpty())
        val before = paths.requestsTo("GET /api/v2/alerts").size
        vm.setPriceAlert("75192-1", AlertDirection.BELOW, "450", Condition.NEW)
        paths.responses["/api/v2/alerts"] = """{"success":true,"alerts":[{"set_number":"75192-1","condition":"N","direction":"below","threshold":450.0}]}"""
        clock.advanceTimeBy(900)
        assertEquals(1, paths.requestsTo("PUT /api/v2/sets/75192-1/alert").size)
        // The state reads the store only when loading: without a reload it would stay empty.
        assertTrue("reloaded", paths.requestsTo("GET /api/v2/alerts").size > before)
        assertEquals(listOf(Money.from(450.0)), vm.setDetailState.value.priceAlerts.map { it.threshold })
    }

    private fun priceFetches() = paths.requests.count { Regex("""^GET /api/v2/sets/75192-1/price(\?|$)""").containsMatchIn(it) }

    @Test
    fun `a new fetch cancels the running one of the same section`() {
        paths.missing += "/api/v2/sets/75192-1/price"
        val vm = vm()
        vm.refresh()
        paths.release()
        // The first fetch is cancelled and gets no answer anymore; only the second one arrives.
        assertEquals(1, priceFetches())
        assertTrue("price there", vm.setDetailState.value.setPrice != null)
        assertEquals(false, vm.setDetailState.value.priceFetch.loading)
    }

    @Test
    fun `if price and history fail, the error is in the state until a new fetch succeeds`() {
        paths.codes["/api/v2/sets/75192-1/price"] = 500
        paths.codes["/api/v2/sets/75192-1/price-history"] = 500
        val vm = vm()
        loaded(vm)
        assertTrue(vm.setDetailState.value.priceFetch is Load.Failure)
        assertTrue(vm.setDetailState.value.historyFetch is Load.Failure)
        assertEquals(ErrorClass.SERVER, vm.setDetailState.value.priceFetch.errorKind)

        paths.codes.clear()
        vm.refresh()
        assertEquals(null, vm.setDetailState.value.priceFetch.errorMessage)
        assertEquals(null, vm.setDetailState.value.historyFetch.errorMessage)
        assertTrue("price there", vm.setDetailState.value.setPrice != null)
    }

    @Test
    fun `an instruction that is too large, unreadable or of another type says so and sends nothing`() {
        val cases = listOf(
            Read.TooLarge to "t${R.string.csv_upload_too_big}",
            Read.Content(null, ByteArray(3)) to "t${R.string.csv_upload_unreadable}",
            Read.Content("application/msword", ByteArray(3)) to "t${R.string.instr_upload_wrong_type}",
        )
        for ((read, message) in cases) {
            val reader = object : FileReader {
                override suspend fun read(file: FileRef): Pair<String?, ByteArray>? = null
                override suspend fun readAtMost(file: FileRef, limit: Long): Read = read
            }
            val vm = vm(reader = reader)
            vm.uploadInstruction("75192-1", FileRef("content://anleitung"))
            assertEquals(message, t.messages.text)
            t.messages.acknowledge()
        }
        assertTrue("nothing uploaded", paths.requests.none { it.startsWith("POST") && "instructions" in it })
    }

    private fun withInstruction() {
        paths.responses["/api/v2/sets/75192-1"] = """{"success":true,"quantity":2,"set":{"set_number":"75192-1","name":"Falke",
            "quantity":2,"instructions":[{"id":7,"set_number":"75192-1","url":"/files/7.pdf","description":"Heft 1",
            "local_path":null,"is_manual":true}]}}"""
    }

    private fun instructionIds(vm: SetDetailViewModel) = vm.setDetailState.value.setDetail?.instructions.orEmpty().map { it.id }

    @Test
    fun `undo brings a removed instruction back and sends nothing`() {
        withInstruction()
        val vm = vm()
        assertEquals("instruction loaded", listOf<Int?>(7), instructionIds(vm))
        vm.deleteInstruction("75192-1", 7)
        assertEquals("hidden while marked", emptyList<Int?>(), instructionIds(vm))
        assertEquals("Heft 1", vm.instructionDelete.value.value?.title)
        vm.instructionDelete.undo()
        assertEquals("back after undo", listOf<Int?>(7), instructionIds(vm))
        assertTrue("nothing deleted", paths.requestsTo("DELETE /api/v2/sets/75192-1/instructions/7").isEmpty())
    }

    @Test
    fun `an instruction leaves the server only when its message ends without undo`() {
        withInstruction()
        paths.responses["/api/v2/sets/75192-1/instructions/7"] = """{"success":true}"""
        val vm = vm()
        vm.deleteInstruction("75192-1", 7)
        assertTrue("not yet", paths.requestsTo("DELETE /api/v2/sets/75192-1/instructions/7").isEmpty())
        vm.instructionDelete.execute()
        assertEquals(1, paths.requestsTo("DELETE /api/v2/sets/75192-1/instructions/7").size)
    }
}
