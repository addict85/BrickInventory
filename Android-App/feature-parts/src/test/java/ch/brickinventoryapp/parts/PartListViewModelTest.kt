package ch.brickinventoryapp.parts

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.parts.ExportResult
import ch.brickinventoryapp.dataapi.parts.PartListsExport
import ch.brickinventoryapp.dataapi.parts.PdfFailure
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.text
import ch.brickinventoryapp.model.domain.PartListJob
import ch.brickinventoryapp.model.domain.PdfProgress
import ch.brickinventoryapp.model.domain.PdfStep
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.parts.ui.PartListsSource
import ch.brickinventoryapp.parts.ui.PlPart
import ch.brickinventoryapp.parts.ui.ResolvedSet
import ch.brickinventoryapp.parts.ui.WantedExport
import ch.brickinventoryapp.parts.ui.missing
import ch.brickinventoryapp.parts.ui.viewmodel.PartListViewModel
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.errorMessage
import ch.brickinventoryapp.uistate.loading
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

/**
 * The build list lives in the ViewModel: list, running fetch and status survive
 * a rotation, the set numbers also a process end. Without network (doubles for
 * the source and export) and with StandardTestDispatcher instead of waiting.
 *
 * Counter-checks:
 *   A  in createNow() the key `"${p.partNumber}|${p.colorId}|${p.colorName}"`
 *      replaced with `"${p.partNumber}|${p.colorName}|${combined.size}"`
 *      (patch build-list-without-merging) → red “identical parts
 *      across several sets are counted together”
 *   B  in applyChangeTo() the remembering in the SavedStateHandle removed → red “the set numbers
 *      survive a process end …”
 *   D  in export() the file not taken into the state → red “a finished
 *      PDF is offered once …”
 *   E  patch pdf-error-empty: errorText() for a failed
 *      job again returns only the server's sentence (even empty) → red “an error always has
 *      a sentence …” (measurable only in the CI)
 *   F  undoRemove() without the branch for an unchanged list (always re-inserting with
 *      generated = false) → red “undo after removing brings back the generated list”;
 *      removalSeen() clearing unconditionally → red “a newer removal keeps its undo”
 *      (not locally runnable, to be checked in CI)
 *   G  openPdf() without `export.open(chooserTitle)` → red “a finished PDF is offered once …”
 *      („The finished list goes to the chooser once“)
 *   H  createNow() without `groups = groups` (the screen would get no groups) → red “the ViewModel hands the
 *      screen the list grouped by color”; loadInventory() without it → red there in its second half
 *      (not measured)
 *
 *   I  (26.12.2026, not measured) the key of A back to the BrickLink number → red “two parts with one BrickLink number
 *      stay two rows”; setPresent() changing only `groups` → red “a compared row corrected by hand …”
 *
 * Robolectric: the grouping sorts with ICU's collator, which a plain JVM test does not have.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class PartListViewModelTest {

    private val tick = StandardTestDispatcher()
    private lateinit var paths: PathServer
    private lateinit var t: TestServices
    private val created = mutableListOf<PartListViewModel>()

    @Before
    fun setUp() {
        Dispatchers.setMain(tick)
        paths = PathServer()
        t = TestServices(paths.server)
    }

    @After
    fun from() {
        created.forEach { it.viewModelScope.cancel() }
        tick.scheduler.advanceUntilIdle()
        Dispatchers.resetMain()
        paths.server.shutdown()
    }

    private class Source(val parts: Map<String, List<PlPart>> = emptyMap()) : PartListsSource {
        val asked = mutableListOf<String>()
        var brake: CompletableDeferred<Unit>? = null
        var stock: List<PlPart>? = null
        override suspend fun resolveSetAt(setNumber: String, serverUrl: String): Outcome<ResolvedSet> {
            asked += setNumber
            brake?.await()
            return Outcome.Success(ResolvedSet("Name $setNumber", parts[setNumber].orEmpty()))
        }
        override suspend fun withInventory(parts: List<PlPart>, looseOnly: Boolean, withSubAccounts: Boolean) = stock
        override fun sorted(parts: Collection<PlPart>) = parts.sortedBy { it.partNumber }
    }

    private class Export(
        val outcome: ExportResult,
        override val progress: Flow<PdfProgress?> = flowOf(null),
    ) : PartListsExport {
        val jobs = mutableListOf<PartListJob>()
        val opened = mutableListOf<String>()
        override suspend fun generate(job: PartListJob): ExportResult {
            jobs += job
            return outcome
        }
        override fun open(chooserTitle: String) { opened += chooserTitle }
    }

    private fun vm(
        source: Source = Source(),
        export: Export = Export(ExportResult.Failure(PdfFailure.Fetch(Outcome.Failure.Network()))),
        wanted: SavedStateHandle = SavedStateHandle(),
    ) = PartListViewModel(t.session, t.hints, source, export, WantedExport(t.setCatalog()), wanted, tick).also { created += it }

    private fun part(nr: String, quantity: Int, color: String = "Rot") =
        PlPart(partNumber = nr, partName = nr, colorName = color, colorHex = null, quantity = quantity, imageUrl = null)

    @Test
    fun `the fetch runs in the ViewModel and delivers the list`() = runTest(tick) {
        val source = Source(mapOf("21318-1" to listOf(part("3001", 4)))).apply { brake = CompletableDeferred() }
        val vm = vm(source)
        vm.createNow("21318")
        advanceUntilIdle()
        assertTrue("During the fetch the list loads", vm.uiState.value.generating.loading)
        assertEquals(R.string.partslist_loading_set, (vm.uiState.value.status as Message.Resource).id)
        source.brake!!.complete(Unit)
        advanceUntilIdle()
        val z = vm.uiState.value
        assertFalse(z.generating.loading)
        assertTrue(z.generated)
        assertEquals(listOf("3001"), z.parts.map { it.partNumber })
        assertEquals("The name from the catalog stands at the set", listOf("Name 21318-1"), z.sets.map { it.name })
        assertEquals(listOf("21318-1"), source.asked)
    }

    @Test
    fun `the ViewModel hands the screen the list grouped by color`() = runTest(tick) {
        val source = Source(mapOf("21318-1" to listOf(part("3002", 1, "Rot"), part("3001", 2, "Blau"), part("3003", 1, "Rot"))))
        val vm = vm(source)
        vm.createNow("21318")
        advanceUntilIdle()
        val groups = vm.uiState.value.groups
        assertEquals(listOf("Blau", "Rot"), groups.map { it.color })
        assertEquals(listOf("3002", "3003"), groups.last().parts.map { it.partNumber })
        source.stock = vm.uiState.value.parts.map { it.copy(present = 1) }
        vm.loadInventory()
        advanceUntilIdle()
        assertEquals("the stock reaches the groups too", listOf(1, 1), vm.uiState.value.groups.last().parts.map { it.present })
    }

    @Test
    fun `equal parts of several sets are added up`() = runTest(tick) {
        val source = Source(
            mapOf(
                "10294-1" to listOf(part("3001", 2), part("3002", 1)),
                "21318-1" to listOf(part("3001", 3), part("3001", 1, color = "Blau")),
            )
        )
        val vm = vm(source)
        vm.addAdd("10294")
        vm.createNow("21318-1")
        advanceUntilIdle()
        val quantities = vm.uiState.value.parts.associate { "${it.partNumber}|${it.colorName}" to it.quantity }
        assertEquals(mapOf("3001|Rot" to 5, "3002|Rot" to 1, "3001|Blau" to 1), quantities)
    }

    @Test
    fun `two parts with one BrickLink number stay two rows`() = runTest(tick) {
        val source = Source(mapOf("10294-1" to listOf("970c00", "970c11").map { part(it, 1).copy(blPartNumber = "970c00") }))
        val vm = vm(source)
        vm.createNow("10294")
        advanceUntilIdle()
        assertEquals(listOf("970c00", "970c11"), vm.uiState.value.parts.map { it.partNumber })
    }

    @Test
    fun `a compared row corrected by hand counts in the wanted list`() = runTest(tick) {
        val rows = listOf(part("3001", 4).copy(blColorId = 5), part("3002", 1).copy(blColorId = 5))
        val source = Source(mapOf("10294-1" to rows))
        val vm = vm(source)
        vm.createNow("10294")
        advanceUntilIdle()
        source.stock = rows.map { it.copy(present = it.quantity) }
        vm.loadInventory()
        advanceUntilIdle()
        vm.setPresent(rows[0].key, 1)
        assertEquals(3, vm.uiState.value.groups.missing)
        assertNull("the comparison's sentence no longer holds", vm.uiState.value.status)
        vm.wantedList.create(vm.uiState.value.parts)
        while (vm.wantedList.state.value.files == null) advanceUntilIdle()
        val file = vm.wantedList.state.value.files!!.files.single()
        assertTrue(file, "<ITEMID>3001</ITEMID>\n  <COLOR>5</COLOR>\n  <MINQTY>3</MINQTY>" in file && "3002" !in file)
    }

    @Test
    fun `a number appears only once in the list`() = runTest(tick) {
        val vm = vm()
        vm.addAdd("10294")
        vm.addAdd("10294-1")
        assertEquals(listOf("10294-1"), vm.uiState.value.sets.map { it.setNumber })
        assertEquals(Message.Resource(R.string.partslist_set_already_added), vm.uiState.value.status)
    }

    @Test
    fun `the set numbers survive the process end, the parts do not`() = runTest(tick) {
        val wanted = SavedStateHandle()
        val before = vm(Source(mapOf("10294-1" to listOf(part("3001", 2)))), wanted = wanted)
        before.createNow("10294")
        advanceUntilIdle()
        val after = vm(wanted = wanted)
        assertEquals(listOf("10294-1"), after.uiState.value.sets.map { it.setNumber })
        assertTrue("A thousand rows do not belong in the bundle", after.uiState.value.parts.isEmpty())
        assertFalse(after.uiState.value.generated)
    }

    @Test
    fun `the stock names what is missing`() = runTest(tick) {
        val source = Source(mapOf("10294-1" to listOf(part("3001", 4), part("3002", 1))))
        val vm = vm(source)
        vm.createNow("10294")
        advanceUntilIdle()
        source.stock = listOf(part("3001", 4).copy(present = 1), part("3002", 1).copy(present = 1))
        vm.loadInventory()
        advanceUntilIdle()
        // Three copies missing, of one part: the quantity form with the number of copies.
        assertEquals("m${R.plurals.partslist_owned_missing}:3", vm.uiState.value.status.text)
        assertEquals(listOf(1, 1), vm.uiState.value.parts.map { it.present })
        source.stock = null
        vm.loadInventory()
        advanceUntilIdle()
        assertEquals(Message.Resource(R.string.partslist_owned_error), vm.uiState.value.status)
        assertEquals(Operation.Done, vm.uiState.value.stock)
    }

    @Test
    fun `a finished PDF is offered once, an error reported`() = runTest(tick) {
        val file = File("teileliste.pdf")
        val export = Export(ExportResult.FileEntry(file))
        val vm = vm(Source(mapOf("10294-1" to listOf(part("3001", 2)))), export)
        vm.createNow("10294")
        advanceUntilIdle()
        vm.export()
        advanceUntilIdle()
        assertEquals(file, vm.uiState.value.pdfFile)
        val job = export.jobs.single()
        assertEquals("The job names the set", listOf("10294-1"), job.sets.map { it.number })
        assertEquals(listOf("3001" to 2), job.rows.map { it.number to it.quantity })
        vm.openPdf("Öffnen mit")
        assertEquals("The finished list goes to the chooser once", listOf("Öffnen mit"), export.opened)
        assertNull(vm.uiState.value.pdfFile)

        val without = vm(Source(mapOf("10294-1" to listOf(part("3001", 2)))))
        without.createNow("10294")
        advanceUntilIdle()
        without.export()
        advanceUntilIdle()
        // The fetch speaks like every fetch (errorMessage), not empty.
        assertTrue(without.uiState.value.pdf is Operation.Failed)
        without.pdfErrorSeen()
        assertEquals(Operation.Done, without.uiState.value.pdf)
    }

    @Test
    fun `an error always has a sentence, even without the server's sentence`() = runTest(tick) {
        for ((reason, expected) in listOf(
            PdfFailure.Job(null) to "t${R.string.pdfexp_server_error}",
            PdfFailure.Job("") to "t${R.string.pdfexp_server_error}",
            PdfFailure.Job("Bild fehlt") to "Bild fehlt",
            PdfFailure.Fetch(Outcome.Failure.Rejected()) to "t${R.string.err_session_expired}",
        )) {
            val vm = vm(Source(mapOf("10294-1" to listOf(part("3001", 2)))), Export(ExportResult.Failure(reason)))
            vm.createNow("10294")
            advanceUntilIdle()
            vm.export()
            advanceUntilIdle()
            assertEquals("$reason", expected, vm.uiState.value.pdf.errorMessage.text)
        }
    }

    @Test
    fun `the state of the export becomes a sentence, the remaining time only while it lasts`() = runTest(tick) {
        val state = MutableStateFlow<PdfProgress?>(PdfProgress(PdfStep.CREATED, 12))
        val vm = vm(export = Export(ExportResult.FileEntry(File("x.pdf")), state))
        backgroundScope.launch { vm.pdfExportStatus.collect {} }
        advanceUntilIdle()
        assertEquals("t${R.string.pdfexp_creating_eta}", vm.pdfExportStatus.value)
        state.value = PdfProgress(PdfStep.CREATED, 0)
        advanceUntilIdle()
        assertEquals("t${R.string.pdfexp_almost_done}", vm.pdfExportStatus.value)
        state.value = null
        advanceUntilIdle()
        assertNull(vm.pdfExportStatus.value)
    }

    @Test
    fun `undo after removing brings back the generated list`() = runTest(tick) {
        val vm = vm(Source(mapOf("10294-1" to listOf(part("3001", 2)), "21318-1" to listOf(part("3002", 1)))))
        vm.addAdd("10294")
        vm.createNow("21318")
        advanceUntilIdle()
        vm.remove(0)
        val r = vm.uiState.value.removed!!
        assertEquals(listOf("21318-1"), vm.uiState.value.sets.map { it.setNumber })
        assertFalse(vm.uiState.value.generated)
        vm.undoRemove(r)
        val z = vm.uiState.value
        assertEquals("Back in its place", listOf("10294-1", "21318-1"), z.sets.map { it.setNumber })
        assertTrue("The list applies again, nothing has changed", z.generated)
        assertNull(z.removed)
    }

    @Test
    fun `undo after a change re-inserts the set, the list must be created anew`() = runTest(tick) {
        val vm = vm()
        vm.addAdd("10294")
        vm.addAdd("21318")
        vm.remove(0)
        val r = vm.uiState.value.removed!!
        vm.addAdd("42100")
        vm.undoRemove(r)
        assertEquals(listOf("10294-1", "21318-1", "42100-1"), vm.uiState.value.sets.map { it.setNumber })
        assertFalse(vm.uiState.value.generated)
    }

    @Test
    fun `a newer removal keeps its undo`() = runTest(tick) {
        val vm = vm()
        vm.addAdd("10294")
        vm.addAdd("21318")
        vm.remove(0)
        val first = vm.uiState.value.removed!!
        vm.remove(0)
        val second = vm.uiState.value.removed!!
        vm.removalSeen(first)
        assertEquals(second, vm.uiState.value.removed)
        vm.removalSeen(second)
        assertNull(vm.uiState.value.removed)
    }
}
