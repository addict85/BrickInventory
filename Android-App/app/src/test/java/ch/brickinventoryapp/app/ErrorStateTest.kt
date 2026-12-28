package ch.brickinventoryapp.app

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.collection.ui.viewmodel.ScanLookup
import ch.brickinventoryapp.collection.ui.viewmodel.SetDetailSources
import ch.brickinventoryapp.collection.ui.viewmodel.SetDetailViewModel
import ch.brickinventoryapp.collection.ui.viewmodel.WantedItemDetail
import ch.brickinventoryapp.collection.ui.viewmodel.WantedListViewModel
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.datacollection.account.testing.testHouseholdRepository
import ch.brickinventoryapp.datacollection.parts.testing.testMinifigsRepository
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.datacollection.testing.testCatalogRepository
import ch.brickinventoryapp.datacollection.testing.testFinancesRepository
import ch.brickinventoryapp.datacollection.testing.testVouchersRepository
import ch.brickinventoryapp.dataremote.testing.InMemoryChartPeriod
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.testPasskeyOrigin
import ch.brickinventoryapp.finances.ui.viewmodel.FinanceViewModel
import ch.brickinventoryapp.finances.ui.viewmodel.VoucherViewModel
import ch.brickinventoryapp.model.file.FileReader
import ch.brickinventoryapp.model.file.FileRef
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.parts.ui.viewmodel.MinifigsViewModel
import ch.brickinventoryapp.parts.ui.viewmodel.PartsViewModel
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.NumbersTexts
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.state.testing.shown
import ch.brickinventoryapp.ui.LoadingIndicator
import ch.brickinventoryapp.ui.loadingIndicator
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.errorKind
import ch.brickinventoryapp.uistate.errorMessage
import ch.brickinventoryapp.uistate.loading
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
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
 * Loading, error, empty and no hit are different states — and every
 * screen with loaded content learns of the error. Previously wishlist,
 * finances, parts, figures and vouchers showed „leer“ after an error, the
 * set detail a spinner without end. Executed against a PathServer without network that
 * first responds 404 and delivers content after „Erneut versuchen“.
 *
 * Counter-checks:
 *   A  loadingIndicator(): `failed` checked after `filtered` → red “an error comes
 *      before Empty and No hit …”
 *   B  WantedListViewModel: the failed fetch no longer stored as Load.Failure → red “the wishlist …”
 *   C  FinanceViewModel: the reload keeps the previous `valuationLoad` instead of `loadOf(v)` → red
 *      “the valuation …” (the old error would stay after the success)
 *   D  Parts.kt: `partsFetch` always Load.Data(Unit) → red “parts and figures …”
 *   E  SetDetailViewModel: the failed fetch no longer stored in `detailFetch` → red “the set detail …”
 *   F  VoucherViewModel: the failed fetch no longer stored in `fetch` → red “the vouchers …”
 *   G  loadError() with ErrorClass.UNKNOWN instead of errorClass(f) → red “the valuation …” and
 *      “parts and figures …” (errorKind)
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ErrorStateTest {

    private lateinit var paths: PathServer
    private lateinit var t: TestServices

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        paths = PathServer()
        t = TestServices(paths.onTick(), io = Dispatchers.Main)
    }

    @After
    fun tearDown() {
        t.cleanUp()
        Dispatchers.resetMain()
        paths.server.shutdown()
    }

    @Test
    fun `an error comes before Empty and No hit, loaded content before everything`() {
        assertEquals(LoadingIndicator.ERROR, loadingIndicator(hasContent = false, loading = false, error = "weg", filtered = true))
        assertEquals(LoadingIndicator.LOADING, loadingIndicator(hasContent = false, loading = true, error = "weg", filtered = false))
        assertEquals(LoadingIndicator.LIST, loadingIndicator(hasContent = true, loading = false, error = "weg", filtered = false))
        assertEquals(LoadingIndicator.NO_HITS, loadingIndicator(hasContent = false, loading = false, error = null, filtered = true))
        assertEquals(LoadingIndicator.EMPTY, loadingIndicator(hasContent = false, loading = false, error = null, filtered = false))
    }

    @Test
    fun `the wishlist reports the error and forgets it on reload`() {
        val vm = t.track(
            WantedListViewModel(
                t.area(),
                t.wantedList(),
                t.alerts(),
                t.accountView,
                WantedItemDetail(testCatalogRepository(t.api), t.wantedList(), testFinancesRepository(t.api)),
                ScanLookup(t.setCatalog(), testCatalogRepository(t.api)),
                SavedStateHandle()
            )
        ).shown {
            it.wantedState
        }
        assertTrue("Error", vm.wantedState.value.fetch.errorMessage != null)
        // No finished sentence in the state: the resource for the kind plus HTTP status.
        assertEquals(Message.Resource(R.string.err_server, listOf(404)), vm.wantedState.value.fetch.errorMessage)
        assertEquals("404 without a body is a server error", ErrorClass.SERVER, vm.wantedState.value.fetch.errorKind)

        paths.responses["/api/v2/wanted"] = """{"success":true,"item":[{"set_number":"10294-1","condition":"N","user_id":1}]}"""
        vm.loadWanted()
        assertTrue("content", vm.wantedState.value.wantedItem.isNotEmpty())
        assertNull(vm.wantedState.value.fetch.errorMessage)
    }

    @Test
    fun `the valuation reports the error and forgets it on reload`() {
        val vm = t.track(FinanceViewModel(t.area(), t.changes, testFinancesRepository(t.api), SavedStateHandle(), InMemoryChartPeriod()))
            .shown { it.financeState }
        assertTrue("Error", vm.financeState.value.valuationLoad is Load.Failure)
        assertEquals(ErrorClass.SERVER, vm.financeState.value.valuationLoad.errorKind)

        paths.responses["/api/v2/finance/valuation"] = """{"success":true,"currency":"CHF"}"""
        vm.loadValuation()
        assertTrue("rating", vm.financeState.value.valuation != null)
        assertNull(vm.financeState.value.valuationLoad.errorMessage)
    }

    @Test
    fun `parts and figures report the error each on their own`() {
        val vm = t.track(PartsViewModel(t.area(), t.changes, t.scrollMemory, testPartsRepository(t.api), t.accountView, SavedStateHandle()))
            .shown { it.partsState }
        vm.loadParts()
        assertTrue("Teilefehler", vm.partsState.value.partsFetch is Load.Failure)
        val fig = t.track(MinifigsViewModel(t.area(), t.changes, testMinifigsRepository(t.api), t.accountView, SavedStateHandle()))
            .shown { it.minifigsState }
        fig.loadMinifigs()
        assertTrue("Figurenfehler", fig.minifigsState.value.minifigsFetch is Load.Failure)
        assertTrue(vm.partsState.value.partsFetch.errorMessage != null)
        assertEquals(ErrorClass.SERVER, vm.partsState.value.partsFetch.errorKind)
        assertEquals(ErrorClass.SERVER, fig.minifigsState.value.minifigsFetch.errorKind)
    }

    @Test
    fun `the set detail reports the error instead of loading forever`() {
        val reader = object : FileReader { override suspend fun read(file: FileRef): Pair<String?, ByteArray>? = null }
        val vm = t.track(
            SetDetailViewModel(
                t.area(),
                t.sets(),
                SetDetailSources(t.setCatalog(), testFinancesRepository(t.api), testHouseholdRepository(t.api), t.alerts(), t.missingParts),
                t.setFiles(),
                reader,
                SavedStateHandle(mapOf("setNumber" to "75192-1"))
            )
        ).shown { it.setDetailState }
        assertTrue("Error", vm.setDetailState.value.detailFetch is Load.Failure)
        assertEquals(false, vm.setDetailState.value.detailFetch.loading)
        assertEquals(ErrorClass.SERVER, vm.setDetailState.value.detailFetch.errorKind)
    }

    @Test
    fun `the vouchers report the error`() {
        val vm = VoucherViewModel(
            repo = testVouchersRepository(t.api),
            texts = NumbersTexts,
            reader = object : FileReader { override suspend fun read(file: FileRef): Pair<String?, ByteArray>? = null },
            messages = t.messages,
            account = testAccountRepository(t.api),
            SavedStateHandle(),
            session = t.session,
            passkeyOrigin = testPasskeyOrigin()
        ).shown { it.state }
        assertTrue("Error", vm.state.value.fetch is Load.Failure)
        assertEquals(ErrorClass.SERVER, vm.state.value.fetch.errorKind)
    }
}
