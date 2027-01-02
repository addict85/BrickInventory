package ch.brickinventoryapp.collection

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.collection.ui.CheckPhase
import ch.brickinventoryapp.collection.ui.viewmodel.EntryViewModel
import ch.brickinventoryapp.collection.ui.viewmodel.ScanLookup
import ch.brickinventoryapp.dataapi.collection.SetCreateStep
import ch.brickinventoryapp.dataapi.collection.SetCreator
import ch.brickinventoryapp.datacollection.testing.testCatalogRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.text
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.SetRecorded
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.state.ui.viewmodel.Texts
import ch.brickinventoryapp.uistate.Returned
import ch.brickinventoryapp.uistate.ScannerOrigin
import ch.brickinventoryapp.uistate.running
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.TestCoroutineScheduler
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
 * The entry ViewModel: scan, add by set number, check display.
 * The event stream of creating is simulated ([SetCreator]); everything else
 * runs in step against a PathServer; "in flight" means held back.
 *
 * Counter-checks (EntryViewModel and its parts ScanResolving, SetRecording):
 *   A  in showExisting() `exists` ignored (always false) → red “a
 *      scanned set that is already there gets opened …”
 *   B  the `finally` in ScanResolving.start() removed → red “an unsuccessful scan
 *      opens the manual entry …” (the check display stays up)
 *   C  when creating, the master-data step not shown → red “creating
 *      shows the server's steps …”
 *   D  an empty error treated as a sentence from the server → red “an
 *      aborted event stream is a network error …”
 *   E  in confirmAddBarcode() the guard `if (state.add.running) return` removed →
 *      red “a second click on confirm …”; likewise if the dialog only
 *      closes after the answer or the owner is not carried along
 *   F  `add = Operation.Done` removed after the answer → red “a failure on
 *      confirm …” and “a second click …”
 *   G  the `return` removed in the parts-list branch → red “nothing is added
 *      from the parts list …”
 *   H  in useScannedSetNumber() the pre-check skipped → red “text
 *      recognition asks the server …” and “an error of the pre-check …”
 *   I  in resolveNumber() carried on after a failed pre-check → red “an error
 *      of the pre-query leads to manual adding …”; without the request for it → red there too
 *   P  a failed stock check ends the barcode scan → red “a resolved barcode survives a failed stock check”;
 *      its message acknowledged → red there too
 *   J  no manual entry on a failed catalog lookup → red “every
 *      unsuccessful path …”
 *   K  in ScanResolving.cancel() the job not cancelled → red “the abort …”
 *   M  in the error branch of resolveBarcode() again always „nicht gefunden“ →
 *      red “a server error on scan does not mean …”; the code not
 *      checked (always the message) → red “an unsuccessful scan …”
 *   O  catalogUnavailable() always null → red “a catalog that cannot answer is named …” (503 case);
 *      CATALOG_NOT_LOADED left out → red at its 404 case
 *   N  storePendingScan() writes nothing (patch entry-scan-not-saved) → red “a scanned
 *      set waiting for confirmation survives a process death”
 *   R  Entry.Run.show() without `current === this` → red “an entry sent to the background …”
 *   S  resolveNumber() without its GALLERY_FILTER branch → red “a number recognised for the gallery search …”;
 *      byHand() without its own → red “a scan for the gallery search that finds nothing …”
 *   T  refused() without `returned` → red “a refused entry comes back …”; byHand() without the number → red “a
 *      failed scan hands over …”
 *   Q  pendingScan() casting to its own type (`as HashMap`, `!!` on a value) → red “state saved by another version …”
 *
 *   V  byNumber() without refreshSets() on Cancelled → red “a creation that breaks off …”
 *   W  SetRecording in viewModelScope again → red “a creation goes on …”
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   capture-cancel-keeps-running  cancelling the check display does not cancel the running fetch
 *       → red “the abort ends the fetch and not only the display”
 *   capture-without-completion  after creation the store does not fetch name and image
 *       → red “the creation shows the server's steps and reports the new set”
 */
@OptIn(ExperimentalCoroutinesApi::class)
class EntryViewModelTest {

    private val clock = TestCoroutineScheduler()
    private val tick = UnconfinedTestDispatcher(clock)
    private lateinit var paths: PathServer
    private lateinit var t: TestServices

    /** Lets the test clock run until nothing is pending, then checks [condition]. */
    private fun until(was: String, condition: () -> Boolean) {
        clock.advanceUntilIdle()
        assertTrue(was, condition())
    }

    /** Like NumbersTexts, but with the arguments — the test also checks WHAT was substituted. */
    private object TextsWithArguments : Texts {
        override fun text(id: Int, vararg args: Any?) = "t$id" + args.joinToString("") { "|$it" }
        override fun quantity(id: Int, count: Int, vararg args: Any?) = "m$id:$count"
        override fun message(error: Outcome.Failure) = "fehler"
        override fun loggedIn() = true
    }

    /** Plays back the steps and records the check phases that were seen along the way. */
    private class Creator(val steps: List<SetCreateStep>) : SetCreator {
        var vm: EntryViewModel? = null
        val seen = mutableListOf<CheckPhase?>()
        var pause = 0L
        var afterStep: (SetCreateStep) -> Unit = {}
        override fun create(request: EntryRequest): Flow<SetCreateStep> = flow {
            for (s in steps) {
                delay(pause)
                emit(s)
                seen += vm?.entryState?.value?.check?.phase
                afterStep(s)
            }
        }
    }

    private fun vm(creator: Creator = Creator(emptyList()), saved: SavedStateHandle = SavedStateHandle()) = t.track(
        EntryViewModel(t.area(), t.sets(), ScanLookup(t.setCatalog(), testCatalogRepository(t.api)), t.wantedList(), creator, saved)
    ).also { creator.vm = it }

    /** The server creates the set anyway; only the list shows whether it did. */
    @Test
    fun `a creation that breaks off reloads the gallery`() {
        val vm = vm(Creator(listOf(SetCreateStep.MasterData("Falke"), SetCreateStep.Failure(""))))
        vm.addSet(EntryRequest("75192"))
        until("the gallery was not asked") {
            paths.requests.any { it.startsWith("GET /api/v2/sets?") || "/changes" in it }
        }
        assertEquals("the set may exist: the form must not invite a second copy", false, vm.barcodeState.value.requestManualEntry)
    }

    /** Leaving the tab while the server looks the set up; the input exists nowhere else. */
    @Test
    fun `a creation goes on when its screen is gone`() {
        val creator = Creator(listOf(SetCreateStep.NoConnection)).apply { pause = 5_000 }
        val vm = vm(creator)
        vm.addSet(EntryRequest("75192"))
        vm.viewModelScope.cancel()
        until("the set did not reach the ordinary way, which keeps it in the outbox") {
            paths.requests.any { it.startsWith("POST /api/v2/sets") }
        }
    }

    @Before
    fun setUp() {
        Dispatchers.setMain(tick)
        paths = PathServer(
            "/api/v2/sets/barcode/5702016616316" to """{"success":true,"set_number":"75192-1","name":"Falke"}""",
            "/api/v2/sets/exists/75192-1" to """{"success":true,"exists":true,"set_number":"75192-1"}""",
            "/api/v2/wanted" to """{"success":true,"was_new":true}""",
        )
        t = TestServices(paths.onTick(), TextsWithArguments, io = tick)
    }

    @After
    fun tearDown() {
        t.cleanUp()
        Dispatchers.resetMain()
        paths.server.shutdown()
    }

    @Test
    fun `a scanned set waiting for confirmation survives a process death`() {
        val saved = SavedStateHandle()
        val first = vm(saved = saved)
        first.resolveBarcode("5702016616316")
        until("confirmation dialog") { first.barcodeState.value.result == "75192-1" }

        val b = vm(saved = saved.afterProcessDeath()).barcodeState.value
        assertEquals(listOf("75192-1", "Falke", ScannerOrigin.GALLERY), listOf(b.result, b.setName, b.source))
        first.cancelBarcode()
        until("a dismissed dialog stays dismissed") { vm(saved = saved.afterProcessDeath()).barcodeState.value.result == null }
    }

    @Test
    fun `state saved by another version starts without a scan or with what it knows`() {
        // The list by position an earlier version wrote under the same name.
        val list = SavedStateHandle(mapOf("entry.scan" to arrayListOf<Any?>("75192-1", "GALLERY", null, null, null, 2017)))
        assertNull(vm(saved = list).barcodeState.value.result)

        val partly = SavedStateHandle(mapOf("entry.scan" to hashMapOf<String, Any?>("result" to "75192-1", "year" to "2017", "new" to 1)))
        val b = vm(saved = partly).barcodeState.value
        assertEquals("75192-1", b.result)
        assertNull("a value of another type is left out", b.year)
        assertTrue("an unknown origin counts as a guess", b.uncertain)
    }

    @Test
    fun `a scanned set that already exists is opened instead of added`() {
        val vm = vm()
        vm.resolveBarcode("5702016616316", ScannerOrigin.GALLERY_SEARCH)
        until("gefunden") { vm.barcodeState.value.foundSet == "75192-1" }
        assertNull("no confirmation dialog", vm.barcodeState.value.result)
        until("check display gone") { vm.entryState.value.check == null }
    }

    /**
     * The scan button next to the gallery's search: the EAN becomes the set number in the
     * search field; nothing is opened or added.
     * Gegenprobe: the GALLERY_FILTER branch removed → red „the set number goes into the search“.
     */
    @Test
    fun `a barcode scanned for the gallery search becomes its set number in the search`() {
        val vm = vm()
        vm.resolveBarcode("5702016616316", ScannerOrigin.GALLERY_FILTER)
        until("the set number goes into the search") { vm.barcodeState.value.searchFor == "75192-1" }
        assertNull("no confirmation dialog", vm.barcodeState.value.result)
        assertNull("nothing is opened", vm.barcodeState.value.foundSet)
        until("check display gone") { vm.entryState.value.check == null }
        vm.searchForConsumed()
        assertNull(vm.barcodeState.value.searchFor)
    }

    @Test
    fun `an unsuccessful scan opens manual adding and clears the check display`() {
        paths.responses["/api/v2/sets/barcode/0000"] = """{"success":false,"code":"barcode_not_a_set","error":"Kein Set"}"""
        paths.codes["/api/v2/sets/barcode/0000"] = 404
        val vm = vm()
        vm.resolveBarcode("0000")
        until("manuell") { vm.barcodeState.value.requestManualEntry }
        assertEquals("t${R.string.vm_barcode_not_found}|0000", t.messages.text)
        until("check display gone") { vm.entryState.value.check == null }
    }

    @Test
    fun `a server error during the scan does not mean the set does not exist`() {
        paths.responses["/api/v2/sets/barcode/0001"] = """{"success":false,"code":"internal_error"}"""
        paths.codes["/api/v2/sets/barcode/0001"] = 500
        val vm = vm()
        vm.resolveBarcode("0001")
        until("manuell") { vm.barcodeState.value.requestManualEntry }
        assertEquals("fehler", t.messages.text)
    }

    @Test
    fun `the creation shows the server's steps and reports the new set`() {
        val creator = Creator(
            listOf(
                SetCreateStep.MasterData("Falke"),
                SetCreateStep.Image,
                SetCreateStep.FastDone,
                SetCreateStep.Done(SetRecorded(number = "75192-1", created = true)),
            )
        )
        val vm = vm(creator)
        vm.addSet(EntryRequest("75192"))
        until("fertig") { vm.entryState.value.check == null && t.messages.text != null }
        assertEquals(
            listOf(CheckPhase.CREATE_MASTER_DATA, CheckPhase.CREATE_IMAGE, CheckPhase.CREATE_COMPLETION),
            creator.seen.take(3)
        )
        assertEquals("t${R.string.vm_added}|75192-1", t.messages.text)
        // Name and image are known only to the server: the store fetches the gallery afterwards.
        until("nachgezogen") { paths.requestsTo("GET /api/v2/sets?").isNotEmpty() }
    }

    /**
     * Counter-check (measured 29.11.2026): the first refreshSets() before delay() removed →
     * red “at once” (0 instead of 1; the tile waited 70 s for its image) and the follow-up
     * fetch in “the creation shows the server's steps …”.
     */
    @Test
    fun `a new set is fetched at once for its image and again after the server's supplement`() {
        val vm = vm(
            Creator(
                listOf(
                    SetCreateStep.Done(
                        SetRecorded(number = "75192-1", created = true, supplementPending = true)
                    )
                )
            )
        )
        vm.addSet(EntryRequest("75192"))
        clock.runCurrent()
        assertEquals("at once", 1, paths.requestsTo("GET /api/v2/sets?").size)
        clock.advanceUntilIdle()
        assertEquals("after the supplement", 2, paths.requestsTo("GET /api/v2/sets?").size)
    }

    /**
     * Counter-check (measured 28.10.2026, kotlinc): the branch `catalogPending`
     * removed → red, "added" is reported (vm_added).
     */
    @Test
    fun `without a catalog the creation reports saved, not added`() {
        val vm = vm(
            Creator(
                listOf(
                    SetCreateStep.Done(
                        SetRecorded(number = "99999-1", created = true, catalogPending = true)
                    )
                )
            )
        )
        vm.addSet(EntryRequest("99999"))
        until("message") { t.messages.text != null }
        assertEquals("t${R.string.vm_set_added_no_catalog}|99999-1", t.messages.text)
    }

    @Test
    fun `an existing set during creation opens the detail view and reports nothing`() {
        val vm = vm(Creator(listOf(SetCreateStep.Done(SetRecorded(number = "75192-1", present = true)))))
        vm.addSet(EntryRequest("75192-1"))
        until("gefunden") { vm.barcodeState.value.foundSet == "75192-1" }
        assertTrue("nothing created, nothing to follow up", paths.requestsTo("GET /api/v2/sets?").isEmpty())
    }

    @Test
    fun `an aborted event stream is a network error, not a sentence of the server`() {
        val vm = vm(Creator(listOf(SetCreateStep.Failure(""))))
        vm.addSet(EntryRequest("75192-1"))
        until("gemeldet") { t.messages.text != null }
        // A network error is formulated via message() ("fehler"); a sentence
        // from the server would come unchanged — here empty — and say nothing.
        assertEquals("t${R.string.vm_add_failed}|75192-1|fehler", t.messages.text)
    }

    @Test
    fun `a scan from the wishlist creates a wishlist item and closes the dialog`() {
        val vm = vm()
        vm.resolveBarcode("5702016616316", ScannerOrigin.WANTED_LIST)
        until("dialog") { vm.barcodeState.value.result == "75192-1" }
        vm.confirmAddBarcode(EntryRequest("75192-1", condition = Condition.USED))
        until("gemeldet") { t.messages.text != null }
        val wantedList = runBlocking { t.wantedList().observeWanted().first().list }
        assertEquals("the watchlist item stands in the store", listOf("75192-1"), wantedList.map { it.setNumber })
        assertEquals("t${R.string.wanted_added}", t.messages.text)
        assertTrue(paths.requestsTo("POST /api/v2/wanted").isNotEmpty())
        assertNull(vm.barcodeState.value.result)
    }

    /** A scan up to the confirmation dialog (source gallery, i.e. without the pre-check). */
    private fun untilToDialog(): EntryViewModel {
        val vm = vm()
        vm.resolveBarcode("5702016616316")
        until("dialog") { vm.barcodeState.value.result == "75192-1" }
        return vm
    }

    @Test
    fun `a second click on confirm does not create the set twice`() {
        paths.responses["/api/v2/sets"] = """{"success":true,"action":"added","set_number":"75192-1"}"""
        paths.missing += "/api/v2/sets"
        val vm = untilToDialog()
        vm.confirmAddBarcode(EntryRequest("75192-1", owner = 2))
        // The dialog closes right away, and creation happens in the background — without a check display.
        assertNull(vm.barcodeState.value.result)
        assertTrue(vm.barcodeState.value.add.running)
        assertNull(vm.entryState.value.check)
        vm.confirmAddBarcode(EntryRequest("75192-1", owner = 2))
        paths.release()
        until("fertig") { !vm.barcodeState.value.add.running }
        assertEquals(1, paths.requestsTo("POST /api/v2/sets").size)
        val body = paths.bodyBytes[paths.requests.indexOf("POST /api/v2/sets")]
        assertTrue(body, "\"owner_user_id\":2" in body)
    }

    @Test
    fun `a failure on confirm names the set number and releases the button`() {
        paths.codes["/api/v2/sets"] = 500
        val vm = untilToDialog()
        vm.confirmAddBarcode(EntryRequest("75192-1"))
        until("gemeldet") { t.messages.text?.startsWith("t${R.string.vm_add_failed}") == true }
        assertEquals("t${R.string.vm_add_failed}|75192-1|fehler", t.messages.text)
        until("frei") { !vm.barcodeState.value.add.running }
    }

    @Test
    fun `nothing is created from the parts list, only the number is passed on`() {
        val vm = vm()
        vm.resolveBarcode("5702016616316", ScannerOrigin.PART_LIST)
        until("dialog") { vm.barcodeState.value.result == "75192-1" }
        vm.confirmAddBarcode(EntryRequest("75192-1"))
        assertEquals("75192-1", vm.barcodeState.value.forPartList)
        assertNull(vm.barcodeState.value.result)
        clock.advanceUntilIdle()
        assertTrue(paths.requestsTo("POST /api/v2/sets").isEmpty())
    }

    @Test
    fun `text recognition asks the server, shows that and opens an existing set`() {
        paths.missing += "/api/v2/sets/exists/75192-1"
        val vm = vm()
        vm.useScannedSetNumber("75192")
        assertEquals(CheckPhase.STOCK, vm.entryState.value.check?.phase)
        paths.release()
        until("gefunden") { vm.barcodeState.value.foundSet == "75192-1" }
        until("check display gone") { vm.entryState.value.check == null }
        assertTrue("an existing set does not ask the catalog", paths.requestsTo("/catalog/").isEmpty())
    }

    @Test
    fun `an error of the pre-query leads to manual adding instead of guessing`() {
        paths.codes["/api/v2/sets/exists/10294-1"] = 500
        val vm = vm()
        vm.useScannedSetNumber("10294")
        until("gemeldet") { t.messages.text == "fehler" }
        until("check display gone") { vm.entryState.value.check == null }
        assertNull(vm.barcodeState.value.result)
        assertTrue("after an error it does not keep asking at random", paths.requestsTo("/catalog/").isEmpty())
        assertTrue("the number can be entered by hand", vm.barcodeState.value.requestManualEntry)
    }

    @Test
    fun `a resolved barcode survives a failed stock check`() {
        paths.codes["/api/v2/sets/exists/75192-1"] = 500
        val vm = vm()
        vm.resolveBarcode("5702016616316", ScannerOrigin.GALLERY_SEARCH)
        until("dialog with the number") { vm.barcodeState.value.result == "75192-1" }
        assertEquals("the failed check is named", "fehler", t.messages.text)
        until("check display gone") { vm.entryState.value.check == null }
    }

    @Test
    fun `every unsuccessful path requests manual adding`() {
        paths.responses["/api/v2/sets/barcode/111"] = """{"success":true,"set_number":""}"""
        paths.responses["/api/v2/sets/exists/10294-1"] = """{"success":true,"exists":false,"set_number":"10294-1"}"""
        paths.responses["/api/v2/catalog/sets/10294-1"] = """{"success":true}"""
        val vm = vm()
        val routes = listOf<Pair<String, () -> Unit>>(
            "EAN ohne Setnummer" to { vm.resolveBarcode("111") },
            "Texterkennung ohne Katalogeintrag" to { vm.useScannedSetNumber("10294") },
            "Katalogabfrage gescheitert" to {
                paths.codes["/api/v2/catalog/sets/10294-1"] = 500
                vm.useScannedSetNumber("10294")
            },
        )
        for ((name, gone) in routes) {
            vm.acknowledgeManualEntry()
            gone()
            until(name) { vm.barcodeState.value.requestManualEntry }
            until("$name: check display gone") { vm.entryState.value.check == null }
        }
    }

    /**
     * 200 with `set: null` is an unknown number; 503/502 say the server could not ask Rebrickable, and
     * 404 catalog_not_loaded is the same from servers before those codes. Then the app names the reason itself.
     */
    @Test
    fun `a catalog that cannot answer is named, the number is entered by hand`() {
        paths.responses["/api/v2/sets/exists/10294-1"] = """{"success":true,"exists":false,"set_number":"10294-1"}"""
        val vm = vm()
        fun refused(code: String) = """{"success":false,"error":"x","code":"$code"}"""
        fun said(text: Int) = "t$text|10294-1"
        val cases = listOf(
            Triple(200, """{"success":true,"set":null}""", said(R.string.vm_barcode_not_found)),
            Triple(503, refused("rebrickable_key_missing"), said(R.string.vm_catalog_key_missing)),
            Triple(503, refused("rebrickable_throttled"), said(R.string.vm_catalog_throttled)),
            Triple(502, refused("rebrickable_unreachable"), said(R.string.vm_catalog_unreachable)),
            Triple(404, refused("catalog_not_loaded"), said(R.string.vm_catalog_not_loaded)),
            Triple(500, """{"success":false,"error":"x"}""", "fehler"),
        )
        for ((status, body, said) in cases) {
            vm.acknowledgeManualEntry()
            t.messages.acknowledge()
            paths.codes["/api/v2/catalog/sets/10294-1"] = status
            paths.responses["/api/v2/catalog/sets/10294-1"] = body
            vm.useScannedSetNumber("10294")
            until("$status $body: said") { t.messages.text == said }
            until("$status: manual entry") { vm.barcodeState.value.requestManualEntry }
        }
    }

    @Test
    fun `the abort ends the fetch and not only the display`() {
        paths.missing += "/api/v2/sets/exists/75192-1"
        val vm = vm()
        vm.useScannedSetNumber("75192")
        assertTrue(vm.entryState.value.check != null)
        vm.cancelCheck()
        assertNull(vm.entryState.value.check)
        paths.release()
        clock.advanceUntilIdle()
        assertNull(
            "the cancelled fetch still opens the set afterwards",
            vm.barcodeState.value.foundSet
        )
    }

    private fun ownedFalcon() {
        paths.responses["/api/v2/catalog/sets/75192-1"] =
            """{"success":true,"set":{"set_number":"75192-1","name":"Falke","year":2017,"theme_id":1,"theme_name":"Star Wars",
               "num_parts":7541,"image_url":null,"minifigs":8,"owned":true,"owned_quantity":2,"bricklink":null,
               "price_comparison_url":null}}"""
        paths.missing += "/api/v2/catalog/sets/75192-1"
    }

    /**
     * "Already in your collection (×2)" arrives after the dialog, which does not wait for it.
     * Gegenprobe: markOwned() not started → red „the dialog names the owned quantity“.
     */
    @Test
    fun `the confirmation dialog learns the owned quantity afterwards`() {
        ownedFalcon()
        val vm = vm()
        vm.resolveBarcode("5702016616316")
        until("dialog without waiting for the catalog") { vm.barcodeState.value.result == "75192-1" && vm.entryState.value.check == null }
        paths.release()
        until("the dialog names the owned quantity") { vm.barcodeState.value.ownershipQuantity == 2 }
    }

    /**
     * The lookup belongs to its scan: a new scan cancels it with the rest instead of letting it write into state
     * that by then answers another question.
     * Gegenprobe: markOwned() launched in the ViewModel's scope instead of the scan's job → red „the old scan's
     * lookup was cancelled“ (2 instead of 0).
     */
    @Test
    fun `a new scan cancels the ownership lookup of the old one`() {
        ownedFalcon()
        val vm = vm()
        vm.resolveBarcode("5702016616316")
        until("dialog") { vm.barcodeState.value.result == "75192-1" }
        vm.resolveBarcode("5702016616316", ScannerOrigin.GALLERY_SEARCH)
        until("the second scan opens the set") { vm.barcodeState.value.foundSet == "75192-1" }
        paths.release()
        clock.advanceUntilIdle()
        assertEquals("the old scan's lookup was cancelled", 0, vm.barcodeState.value.ownershipQuantity)
    }

    @Test
    fun `an entry sent to the background is still created, its display stays closed`() {
        val creator = Creator(
            listOf(
                SetCreateStep.MasterData("Falke"),
                SetCreateStep.Image,
                SetCreateStep.Done(SetRecorded(number = "75192-1", created = true)),
            )
        )
        val vm = vm(creator)
        creator.afterStep = { if (it is SetCreateStep.MasterData) vm.cancelCheck() }
        vm.addSet(EntryRequest("75192"))
        until("reported as added") { t.messages.text == "t${R.string.vm_added}|75192-1" }
        assertEquals("only the step before is seen", listOf(CheckPhase.CREATE_MASTER_DATA, null, null), creator.seen)
    }

    @Test
    fun `a number recognised for the gallery search goes into the search and opens nothing`() {
        val vm = vm()
        vm.useScannedSetNumber("75192", ScannerOrigin.GALLERY_FILTER)
        until("the number goes into the search") { vm.barcodeState.value.searchFor == "75192-1" }
        assertNull("nothing is opened", vm.barcodeState.value.foundSet)
        assertTrue("the search needs no lookup", paths.requestsTo("/api/v2/").isEmpty())
    }

    @Test
    fun `a scan for the gallery search that finds nothing leads back to the search, not to adding`() {
        paths.codes["/api/v2/sets/barcode/0000"] = 404
        val vm = vm()
        for (scanned in listOf(true, false)) {
            if (scanned) vm.resolveBarcode("0000", ScannerOrigin.GALLERY_FILTER) else vm.manualRecord(ScannerOrigin.GALLERY_FILTER)
            until("the search takes the focus") { vm.barcodeState.value.focusSearch }
            assertNull("no add form", vm.barcodeState.value.manual)
            vm.searchFocused()
        }
    }

    @Test
    fun `a failed scan hands over the recognised number and the reason`() {
        paths.responses["/api/v2/sets/exists/10294-1"] = """{"success":true,"exists":false,"set_number":"10294-1"}"""
        paths.responses["/api/v2/catalog/sets/10294-1"] = """{"success":true,"set":null}"""
        val vm = vm()
        vm.useScannedSetNumber("10294")
        until("manual entry") { vm.barcodeState.value.requestManualEntry }
        val handed = vm.barcodeState.value.manual
        assertEquals(Returned(EntryRequest("10294-1"), "t${R.string.vm_barcode_not_found}|10294-1"), handed)
        vm.acknowledgeManualEntry()
        assertNull("taken once", vm.barcodeState.value.manual)
    }

    @Test
    fun `a refused entry comes back with everything that was typed, by number, by scan and for the wishlist`() {
        val typed = EntryRequest("75192-1", 3, 99.5.asMoney(), Condition.USED, storageLocation = "Regal A", currency = CurrencyCode.EUR)
        val byNumber = vm(Creator(listOf(SetCreateStep.Failure("No space left"))))
        byNumber.addSet(typed)
        until("by number") { byNumber.barcodeState.value.requestManualEntry }
        assertEquals(Returned(typed, "t${R.string.vm_add_failed}|75192-1|fehler"), byNumber.barcodeState.value.manual)

        paths.codes["/api/v2/sets"] = 500
        val scanned = untilToDialog()
        scanned.confirmAddBarcode(typed)
        until("by scan") { scanned.barcodeState.value.requestManualEntry }
        assertEquals(typed, scanned.barcodeState.value.manual?.entry)

        paths.codes["/api/v2/wanted"] = 500
        val wish = vm()
        wish.resolveBarcode("5702016616316", ScannerOrigin.WANTED_LIST)
        until("dialog") { wish.barcodeState.value.result == "75192-1" }
        wish.confirmAddBarcode(typed)
        until("wishlist") { wish.barcodeState.value.requestManualEntry }
        assertEquals(Returned(typed, "t${R.string.vm_error}|fehler"), wish.barcodeState.value.manual)
    }
}

/** What a recreated ViewModel finds after a process death: only the values saved in the handle. */
private fun SavedStateHandle.afterProcessDeath() = SavedStateHandle(keys().associateWith { get<Any?>(it) })
