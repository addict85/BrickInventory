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
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.ui.PageState
import ch.brickinventoryapp.state.ui.viewmodel.AreaContext
import ch.brickinventoryapp.state.ui.viewmodel.FilterChoice
import ch.brickinventoryapp.state.ui.viewmodel.Messages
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

    /** Not the screen's scope: leaving the tab would drop the input before it reached the server or the outbox. */
    private val recording = SetRecording(sets, creator, messages, PageState(_barcodeState), entryVm, area.writes)

    init {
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

    public fun addSet(request: EntryRequest): Unit = recording.byNumber(request)

    /** The confirmation dialog after a scan: watchlist, hand to the parts list, or enter. */
    override fun confirmAddBarcode(request: EntryRequest) {
        val state = _barcodeState.value
        if (state.add.running) return
        when (state.source) {
            ScannerOrigin.WANTED_LIST -> {
                viewModelScope.launch {
                    val refused = createWantedItem(wantedList, messages, request) ?: return@launch
                    _barcodeState.update { it.copy(requestManualEntry = true, returned = refused) }
                }
                cancelBarcode()
            }
            ScannerOrigin.PART_LIST -> _barcodeState.update { withoutResult(it).copy(forPartList = request.setNumber) }
            ScannerOrigin.GALLERY, ScannerOrigin.GALLERY_SEARCH, ScannerOrigin.GALLERY_FILTER -> recording.scanned(request)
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
        _barcodeState.update {
            val search = origin == ScannerOrigin.GALLERY_FILTER
            it.copy(source = origin, requestManualEntry = !search, returned = null, focusSearch = search)
        }
    }

    override fun acknowledgeManualEntry() {
        _barcodeState.update { it.copy(requestManualEntry = false, returned = null) }
    }

    override fun searchFocused() {
        _barcodeState.update { it.copy(focusSearch = false) }
    }

    override fun clearBarcodeForPartsList() {
        _barcodeState.update { it.copy(forPartList = null) }
    }

    override fun cancelCheck(): Unit = scan.cancel()
}

private const val SCAN = "entry.scan"

/**
 * The confirmation dialog's values by name; null without a pending result. An update can meet the state an earlier
 * version saved, so reading takes only what it knows and starts without a scan when the set number is missing.
 */
private fun SavedStateHandle.storePendingScan(b: BarcodeUiState) {
    this[SCAN] = b.result?.let {
        hashMapOf(
            "result" to it, "source" to b.source.name, "name" to b.setName, "image" to b.imageUrl,
            "imageLocal" to b.imageLocal, "year" to b.year, "pieces" to b.pieces, "theme" to b.theme,
            "minifigs" to b.minifigs, "owned" to b.ownershipQuantity, "unsafe" to b.uncertain,
        )
    }
}

private fun SavedStateHandle.pendingScan(): BarcodeUiState? {
    val v = get<Any>(SCAN) as? Map<*, *> ?: return null
    return BarcodeUiState(
        result = v["result"] as? String ?: return null,
        source = ScannerOrigin.entries.firstOrNull { it.name == v["source"] } ?: ScannerOrigin.GALLERY,
        setName = v["name"] as? String, imageUrl = v["image"] as? String, imageLocal = v["imageLocal"] as? String,
        year = v["year"] as? Int, pieces = v["pieces"] as? Int, theme = v["theme"] as? String,
        minifigs = v["minifigs"] as? Int, ownershipQuantity = v["owned"] as? Int ?: 0,
        // Without the mark the number counts as a guess, and the dialog says so.
        uncertain = v["unsafe"] as? Boolean ?: true,
    )
}
