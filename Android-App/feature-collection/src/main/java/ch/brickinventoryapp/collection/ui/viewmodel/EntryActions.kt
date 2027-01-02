package ch.brickinventoryapp.collection.ui.viewmodel

import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.uistate.ScannerOrigin

/**
 * What the capture dialogs trigger. They sit above every screen; as an
 * interface they can be shown and tested with a fixed state.
 */
public interface EntryActions {
    public fun confirmAddBarcode(request: EntryRequest)
    public fun cancelBarcode()
    public fun cancelCheck()
}

/**
 * What the screens report once they have taken over a scan's result (found set, search, manual
 * entry, parts list). Apart from [EntryActions], which the capture dialogs trigger: these come
 * from the gallery and the entry frame, after the dialog is gone.
 */
internal interface ScanHandoff {
    /** The gallery has navigated to the found set. */
    fun gallerySearchFoundConsumed()

    /** The gallery has put the scanned set number into its search. */
    fun searchForConsumed()

    /** Enter by hand, without a scan having happened first (camera not permitted): in the form, or in the search it was for. */
    fun manualRecord(origin: ScannerOrigin)

    fun acknowledgeManualEntry()

    /** The gallery has put the focus into its search field. */
    fun searchFocused()

    /** The parts list has taken over the scanned set number. */
    fun clearBarcodeForPartsList()
}
