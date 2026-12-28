package ch.brickinventoryapp.parts

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModelStore
import ch.brickinventoryapp.dataapi.collection.MissingPartsRepository
import ch.brickinventoryapp.dataapi.collection.StoredMissing
import ch.brickinventoryapp.dataapi.collection.UnsentMissing
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.model.domain.MissingParts
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.parts.ui.PartListsSource
import ch.brickinventoryapp.parts.ui.PlPart
import ch.brickinventoryapp.parts.ui.ResolvedSet
import ch.brickinventoryapp.parts.ui.SetBuildListUiState.Keeping
import ch.brickinventoryapp.parts.ui.WantedExport
import ch.brickinventoryapp.parts.ui.viewmodel.SetBuildListViewModel
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The build list opened from a set's detail: what is there starts as what is needed minus what was stored, a reduced
 * row is saved after a pause or at once when the page goes, and nothing is ever saved from an incomplete reading.
 *
 * Counter-checks (measured 26.12.2026: A, B; the others not):
 *   A  presentAfter() returning 0 for every row → red “every row starts complete, minus what is stored”
 *   B  saveNow() empty and `pendingInput` without its closing → red “leaving saves at once” (nothing saved)
 *   C  setPresent() saving whatever [Keeping] says → red “nothing is saved for a foreign set …”
 *   D  open() showing the list although the stored one could not be read → red “without the stored list …”
 *   E  the clean-up in show() struck → red “a stored row the list no longer has is dropped”
 *   F  importParts() without the reload → red “a set without parts …”
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class) // ICU's collator groups the rows.
class SetBuildListViewModelTest {

    private val tick = StandardTestDispatcher()
    private val paths = PathServer()
    private lateinit var t: TestServices
    private val models = ViewModelStore()
    private val collectors = CoroutineScope(tick)

    @Before
    fun setUp() {
        Dispatchers.setMain(tick)
        t = TestServices(paths.onTick(), io = tick)
        t.session.loggedIn(admin = false)
    }

    @After
    fun tearDown() {
        models.clear()
        collectors.cancel()
        tick.scheduler.advanceUntilIdle()
        t.cleanUp()
        Dispatchers.resetMain()
        paths.server.shutdown()
    }

    private class Stored(var loaded: Outcome<StoredMissing>) : MissingPartsRepository {
        val saved = mutableListOf<MissingParts>()
        var imports = 0
        override suspend fun load(setNumber: String) = loaded
        override suspend fun save(setNumber: String, missing: MissingParts): Outcome<Unit> {
            assertEquals(SET, setNumber)
            saved += missing
            return Outcome.Success(Unit)
        }
        override fun observeUnsent(setNumber: String): Flow<UnsentMissing> = flowOf(UnsentMissing(null, 0))
        override suspend fun importParts(setNumber: String): Outcome<Unit> {
            imports++
            return Outcome.Success(Unit)
        }
    }

    private class Source(var set: Outcome<ResolvedSet>) : PartListsSource {
        override suspend fun resolveSetAt(setNumber: String, serverUrl: String) = set
        override suspend fun withInventory(parts: List<PlPart>, looseOnly: Boolean, withSubAccounts: Boolean) =
            parts.map { it.copy(present = 1) }
        override fun sorted(parts: Collection<PlPart>) = parts.toList()
    }

    private val brick = PlPart("3001", partName = "Brick", colorName = "Red", colorHex = null, colorId = 4, quantity = 6, imageUrl = null)
    private val plate = brick.copy(partNumber = "3020", colorId = 15, quantity = 4)
    private val figure = brick.copy(partNumber = "sw0001", quantity = 2, isFig = true)
    private val whole = ResolvedSet("Bauernhaus", listOf(brick, plate, figure))

    private fun owned(missing: MissingParts = MissingParts()) = Outcome.Success(StoredMissing(owned = true, kept = true, missing))

    private fun open(stored: Stored, source: Source = Source(Outcome.Success(whole))): SetBuildListViewModel {
        val vm = SetBuildListViewModel(t.area(), source, stored, WantedExport(t.setCatalog()), SavedStateHandle(mapOf("setNumber" to SET)))
        models.put("list", vm)
        collectors.launch { vm.state.collect {} }
        return vm.also { tick.scheduler.advanceUntilIdle() }
    }

    private fun SetBuildListViewModel.present() =
        state.value.groups.flatMap { it.parts }.associate { it.partNumber to it.present }

    @Test
    fun `every row starts complete, minus what is stored`() = runTest(tick) {
        val vm = open(Stored(owned(MissingParts(mapOf(PartialKey("3001", 4) to 2), mapOf("sw0001" to 9)))))
        assertEquals(mapOf("3001" to 4, "3020" to 4, "sw0001" to 0), vm.present())
        assertEquals("two bricks and both figures", 4, vm.state.value.missing)
        assertEquals("Bauernhaus" to Keeping.SAVED, vm.state.value.name to vm.state.value.keeping)
    }

    @Test
    fun `a reduced row is saved once after a pause, with the whole list`() = runTest(tick) {
        val stored = Stored(owned(MissingParts(minifigs = mapOf("sw0001" to 1))))
        val vm = open(stored)
        vm.setPresent(brick.key, 5)
        vm.setPresent(brick.key, 4)
        advanceTimeBy(500)
        runCurrent()
        assertEquals("still typing", emptyList<MissingParts>(), stored.saved)
        advanceUntilIdle()
        assertEquals(listOf(MissingParts(mapOf(PartialKey("3001", 4) to 2), mapOf("sw0001" to 1))), stored.saved)
        vm.setPresent(brick.key, 6)
        vm.setPresent(figure.key, 2)
        advanceUntilIdle()
        assertEquals("complete again", MissingParts(), stored.saved.last())
    }

    @Test
    fun `leaving saves at once, with the arrow and when the page is closed`() = runTest(tick) {
        val stored = Stored(owned())
        val vm = open(stored)
        vm.setPresent(plate.key, 3)
        vm.saveNow()
        runCurrent()
        assertEquals(1, stored.saved.size)
        vm.setPresent(plate.key, 2)
        models.clear()
        runCurrent()
        assertEquals(2, stored.saved.last().parts[PartialKey("3020", 15)])
    }

    @Test
    fun `nothing is saved for a foreign set, an older server or an incomplete list`() = runTest(tick) {
        for ((keeping, answer, set) in listOf(
            Triple(Keeping.FOREIGN, StoredMissing(owned = false, kept = false), whole),
            Triple(Keeping.OLD_SERVER, StoredMissing(owned = true, kept = false), whole),
            Triple(Keeping.INCOMPLETE, StoredMissing(owned = true, kept = true), whole.copy(complete = false)),
        )) {
            val stored = Stored(Outcome.Success(answer))
            val vm = open(stored, Source(Outcome.Success(set)))
            assertEquals(keeping, vm.state.value.keeping)
            assertEquals("the own stock only for a foreign set", if (keeping == Keeping.FOREIGN) 1 else 6, vm.present()["3001"])
            vm.setPresent(brick.key, 0)
            vm.saveNow()
            advanceUntilIdle()
            assertEquals("the row still changes", 0, vm.present()["3001"])
            assertEquals("$keeping", emptyList<MissingParts>(), stored.saved)
        }
    }

    @Test
    fun `without the stored list or the parts nothing is shown, and trying again helps`() = runTest(tick) {
        val stored = Stored(Outcome.Failure.Network())
        val source = Source(Outcome.Success(whole))
        val vm = open(stored, source)
        assertTrue(vm.state.value.fetch is Load.Failure && vm.state.value.groups.isEmpty())
        stored.loaded = owned()
        source.set = Outcome.Failure.Refusal("no key")
        vm.refresh()
        advanceUntilIdle()
        assertTrue(vm.state.value.fetch is Load.Failure && vm.state.value.groups.isEmpty())
        source.set = Outcome.Success(whole)
        vm.refresh()
        advanceUntilIdle()
        assertEquals(6, vm.present()["3001"])
        assertEquals(emptyList<MissingParts>(), stored.saved)
    }

    @Test
    fun `a stored row the list no longer has is dropped`() = runTest(tick) {
        val stored = Stored(owned(MissingParts(mapOf(PartialKey("3001", 4) to 2, PartialKey("gone", 4) to 3))))
        open(stored)
        assertEquals(listOf(MissingParts(mapOf(PartialKey("3001", 4) to 2))), stored.saved)
    }

    @Test
    fun `a set without parts can ask for its import once more`() = runTest(tick) {
        val stored = Stored(owned(MissingParts(mapOf(PartialKey("3001", 4) to 2))))
        val source = Source(Outcome.Success(whole.copy(parts = emptyList())))
        val vm = open(stored, source)
        assertTrue(vm.state.value.fetch is Load.Data && vm.state.value.groups.isEmpty())
        source.set = Outcome.Success(whole)
        vm.importParts()
        advanceUntilIdle()
        assertEquals(1, stored.imports)
        assertEquals(4, vm.present()["3001"])
        assertEquals("an empty list said nothing about the stored one", emptyList<MissingParts>(), stored.saved)
    }

    private companion object {
        const val SET = "91126-1"
    }
}
