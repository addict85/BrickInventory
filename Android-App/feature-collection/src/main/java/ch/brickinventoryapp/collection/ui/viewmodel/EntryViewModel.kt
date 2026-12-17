package ch.brickinventoryapp.collection.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.collection.ui.BarcodeUiState
import ch.brickinventoryapp.collection.ui.Entry
import ch.brickinventoryapp.collection.ui.EntryUiState
import ch.brickinventoryapp.dataapi.collection.SetCreator
import ch.brickinventoryapp.dataapi.collection.SetsRepository
import ch.brickinventoryapp.dataapi.collection.WantedRepository
import ch.brickinventoryapp.model.domain.CatalogSetView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.ui.PageState
import ch.brickinventoryapp.state.ui.viewmodel.AreaContext
import ch.brickinventoryapp.state.ui.viewmodel.FilterChoice
import ch.brickinventoryapp.state.ui.viewmodel.Messages
import ch.brickinventoryapp.state.ui.viewmodel.logoutSequence
import ch.brickinventoryapp.uistate.ScannerOrigin
import ch.brickinventoryapp.uistate.running
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Entering sets by barcode, text recognition or number. Tied to the destination that scans (EntryFrameRoute):
 * the scanner hands its result back there, and no other destination reads it.
 */
@HiltViewModel
public class EntryViewModel @Inject constructor(
    area: AreaContext,
    private val sets: SetsRepository,
    private val lookup: ScanLookup,
    private val wantedList: WantedRepository,
    private val creator: SetCreator,
    private val saved: SavedStateHandle,
) : ViewModel(), FilterChoice by area.filter, EntryActions, ScanHandoff {
    private val session: Session = area.session
    private val messages: Messages = area.messages

    public val state: StateFlow<AppUiState> = session.state

    private val _barcodeState = MutableStateFlow(saved.pendingScan() ?: BarcodeUiState())
    public val barcodeState: StateFlow<BarcodeUiState> = _barcodeState.asStateFlow()

    private val entryVm = Entry()
    internal val entryState: StateFlow<EntryUiState> = entryVm.state

    private val scan = ScanResolving(lookup, messages, PageState(_barcodeState), entryVm, viewModelScope)
    private val recording = SetRecording(sets, creator, messages, PageState(_barcodeState), entryVm, viewModelScope)

    init {
        logoutSequence(session) { reset() }
        // A scanned set waiting for "add" survives a process death: scanning again in a shop
        // is the effort the dialog saves. What is running (add, check) does not come back.
        viewModelScope.launch { _barcodeState.collect { saved.storePendingScan(it) } }
    }

    /** Resolve a barcode; the check display stands until the question is answered. */
    public fun resolveBarcode(value: String, origin: ScannerOrigin = ScannerOrigin.GALLERY): Unit = scan.barcode(value, origin)

    /** Take over a recognized set number (text recognition). */
    public fun useScannedSetNumber(raw: String, origin: ScannerOrigin = ScannerOrigin.GALLERY): Unit = scan.setNumber(raw, origin)

    /** Sets from the catalog for what is typed in the add dialog: most people know the name, not the number. */
    public suspend fun suggestSets(text: String): List<CatalogSetView> = lookup.suggestions(text)

    public fun addSet(wish: EntryRequest): Unit = recording.byNumber(wish)

    /** The confirmation dialog after a scan: watchlist, hand to the parts list, or enter. */
    override fun confirmAddBarcode(wish: EntryRequest) {
        val state = _barcodeState.value
        if (state.add.running) return
        when (state.source) {
            ScannerOrigin.WANTED_LIST -> {
                viewModelScope.launch {
                    messages.show(createWantedItem(wantedList, messages, wish.setNumber, wish.condition ?: Condition.NEW, wish.owner))
                }
                cancelBarcode()
            }
            ScannerOrigin.PART_LIST -> _barcodeState.update { withoutResult(it).copy(forPartList = wish.setNumber) }
            ScannerOrigin.GALLERY, ScannerOrigin.GALLERY_SEARCH, ScannerOrigin.GALLERY_FILTER -> recording.scanned(wish)
        }
    }

    override fun cancelBarcode() {
        _barcodeState.update { withoutResult(it) }
    }

    override fun gallerySearchFoundConsumed() {
        _barcodeState.update { it.copy(foundSet = null) }
    }

    override fun searchForConsumed() {
        _barcodeState.update { it.copy(searchFor = null) }
    }

    override fun manualRecord(origin: ScannerOrigin) {
        _barcodeState.update { it.copy(source = origin, requestManualEntry = true) }
    }

    override fun acknowledgeManualEntry() {
        _barcodeState.update { it.copy(requestManualEntry = false) }
    }

    override fun clearBarcodeForPartsList() {
        _barcodeState.update { it.copy(forPartList = null) }
    }

    override fun cancelCheck(): Unit = scan.cancel()

    private fun reset() {
        cancelCheck()
        _barcodeState.value = BarcodeUiState()
    }
}

private const val SCAN = "entry.scan"

/** The confirmation dialog's values as a bundle-safe list; null without a pending result. */
private fun SavedStateHandle.storePendingScan(b: BarcodeUiState) {
    this[SCAN] = b.result?.let {
        arrayListOf(
            it, b.source.name, b.setName, b.imageUrl, b.imageLocal, b.year, b.pieces, b.theme, b.minifigs,
            b.ownershipQuantity, b.unsafe
        )
    }
}

private fun SavedStateHandle.pendingScan(): BarcodeUiState? {
    val v = get<ArrayList<Any?>>(SCAN) ?: return null
    return BarcodeUiState(
        result = v[0] as String, source = ScannerOrigin.entries.firstOrNull { it.name == v[1] } ?: ScannerOrigin.GALLERY,
        setName = v[2] as String?, imageUrl = v[3] as String?, imageLocal = v[4] as String?, year = v[5] as Int?,
        pieces = v[6] as Int?, theme = v[7] as String?, minifigs = v[8] as Int?, ownershipQuantity = v[9] as Int,
        unsafe = v[10] as Boolean,
    )
}
