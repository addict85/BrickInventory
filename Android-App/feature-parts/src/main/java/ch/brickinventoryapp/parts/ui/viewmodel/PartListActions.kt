package ch.brickinventoryapp.parts.ui.viewmodel

import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.parts.ui.PartListUiState.RemovedSet

/** Building the list: sets in and out (with „Undo“), the switches, creating it and comparing the stock. */
internal interface PartListActions {
    fun addAdd(nr: String)
    fun remove(index: Int)
    fun undoRemove(r: RemovedSet)

    /** The snackbar ended without „Undo“. */
    fun removalSeen(r: RemovedSet)

    /** „Zurücksetzen“: sets and parts gone, the switches stay. */
    fun empty()
    fun setLooseOnly(on: Boolean)
    fun setWithSubAccounts(on: Boolean)
    fun createNow(input: String)
    fun loadInventory()

    /** Corrects by hand what the comparison entered. */
    fun setPresent(key: PartialKey, present: Int)
}

/**
 * The PDF of a finished list: export, hand-over to a viewer, a seen error. Apart from the
 * list, because it runs as a service and outlives the page.
 */
internal interface PartListPdfActions {
    fun export()
    fun openPdf(chooserTitle: String)
    fun pdfErrorSeen()
}
