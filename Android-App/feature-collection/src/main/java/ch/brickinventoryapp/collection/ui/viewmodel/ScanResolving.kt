package ch.brickinventoryapp.collection.ui.viewmodel

import ch.brickinventoryapp.collection.ui.BarcodeUiState
import ch.brickinventoryapp.collection.ui.CheckPhase
import ch.brickinventoryapp.collection.ui.Entry
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.PageState
import ch.brickinventoryapp.state.ui.viewmodel.Messages
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.ScannerOrigin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * From a scan to the confirmation dialog: barcode or recognized number, the check display while it runs, and
 * where the result goes (found set, search, dialog). One job at a time: a new scan cancels the old one and
 * everything it started, otherwise the display would answer a question nobody is asking anymore.
 */
internal class ScanResolving(
    private val lookup: ScanLookup,
    private val messages: Messages,
    private val state: PageState<BarcodeUiState>,
    private val check: Entry,
    private val scope: CoroutineScope,
) {
    private var job: Job? = null

    fun barcode(value: String, origin: ScannerOrigin) = start(origin) { resolveBarcode(value) }

    /**
     * The server is asked whether the set is already in view — not the loaded list, which only knows one page and
     * not the sub-accounts.
     */
    fun setNumber(raw: String, origin: ScannerOrigin) = start(origin) { resolveNumber(raw) }

    /** The cancel button of the check display: a running scan is aborted, the display cleared. */
    fun cancel() {
        job?.cancel()
        job = null
        check.done()
    }

    private fun start(origin: ScannerOrigin, resolve: suspend CoroutineScope.() -> Unit) {
        job?.cancel()
        state.update { it.copy(source = origin) }
        job = scope.launch {
            // Several early returns: only the `finally` reliably clears the display.
            try {
                resolve()
            } finally {
                check.done()
            }
        }
    }

    private suspend fun CoroutineScope.resolveBarcode(value: String) {
        check.show(value, CheckPhase.BARCODE)
        val found = when (val r = lookup.barcode(value)) {
            is Outcome.Success -> r.data
            is Outcome.Failure -> {
                // "Not found" only if the server says so; a network error tells you nothing about the barcode.
                val notFound = r.code == ErrorCode.BARCODE_NO_SET
                messages.show(if (notFound) messages.text(R.string.vm_barcode_not_found, value) else messages.messageForSnackbar(r))
                state.update { it.copy(result = null, requestManualEntry = true) }
                return
            }
        }
        val setNum = found.setNumber
        // The barcode named its set: a stock check that fails costs only „already there“, not the scan. Its message
        // stays, and the dialog goes on with the number.
        var checkFailed = false
        when {
            setNum.isBlank() -> {
                messages.show(messages.text(R.string.vm_barcode_not_found, value))
                state.update { it.copy(requestManualEntry = true) }
            }
            state.value.source == ScannerOrigin.GALLERY_FILTER -> {
                messages.acknowledge()
                state.update { it.copy(searchFor = setNum) }
            }
            state.value.source == ScannerOrigin.GALLERY_SEARCH &&
                showExisting(setNum).also { checkFailed = it == null } == true -> Unit
            else -> {
                if (!checkFailed) messages.acknowledge()
                state.update {
                    it.copy(
                        result = setNum, setName = found.name ?: setNum, imageUrl = found.imageUrl, imageLocal = found.imageLocal,
                        year = found.year, pieces = found.pieces, theme = found.theme, minifigs = found.minifigs,
                        uncertain = found.uncertain, add = Operation.Done, ownershipQuantity = 0,
                    )
                }
                // "Already in your collection (×N)": a child of this scan, so the display does not wait on it and
                // a new scan cancels it with the rest.
                launch { markOwned(setNum) }
            }
        }
    }

    private suspend fun markOwned(setNum: String) {
        val ownership = (lookup.catalogDetail(setNum) as? Outcome.Success)?.data
        if (ownership?.owned == true && state.value.result == setNum) {
            state.update { it.copy(ownershipQuantity = ownership.ownedQuantity.coerceAtLeast(1)) }
        }
    }

    private suspend fun resolveNumber(raw: String) {
        val setNum = raw.trim().let { if (it.contains("-")) it else "$it-1" }
        check.show(setNum, CheckPhase.STOCK)
        val fromList = state.value.source in setOf(ScannerOrigin.PART_LIST, ScannerOrigin.WANTED_LIST)
        if (!fromList) {
            when (showExisting(setNum)) {
                true -> return
                false -> Unit
                // A recognized text may be misread, so it is not carried on unchecked: the user enters the number.
                null -> return state.update { it.copy(requestManualEntry = true) }
            }
        }
        when (val r = lookup.catalogDetail(setNum)) {
            is Outcome.Success -> {
                val d = r.data
                if (d == null) {
                    messages.show(messages.text(R.string.vm_barcode_not_found, setNum))
                    state.update { it.copy(requestManualEntry = true) }
                    return
                }
                messages.acknowledge()
                state.update {
                    it.copy(
                        result = d.setNumber, setName = d.name ?: d.setNumber, imageUrl = d.imageUrl, imageLocal = d.imageLocal,
                        year = d.year, pieces = d.numParts, theme = d.themeName, minifigs = d.minifigs, uncertain = true,
                        add = Operation.Done, ownershipQuantity = if (d.owned) d.ownedQuantity.coerceAtLeast(1) else 0,
                    )
                }
            }
            is Outcome.Failure -> {
                val unavailable = catalogUnavailable(r.code)
                messages.show(unavailable?.let { messages.text(it, setNum) } ?: messages.messageForSnackbar(r))
                state.update { it.copy(requestManualEntry = true) }
            }
        }
    }

    /** Is the set already in view? Then the gallery opens it instead of entering it. Null: it could not be asked, which is reported. */
    private suspend fun showExisting(setNum: String): Boolean? {
        check.show(setNum, CheckPhase.STOCK)
        return when (val present = lookup.inView(setNum)) {
            is Outcome.Success -> {
                val found = present.data
                if (found != null) {
                    messages.acknowledge()
                    state.update { it.copy(foundSet = found) }
                }
                found != null
            }
            is Outcome.Failure -> {
                messages.show(messages.messageForSnackbar(present))
                null
            }
        }
    }
}

/**
 * The server could not ask its catalog source: the app names why, in its own language, since the number may
 * well be right and is entered by hand next. catalog_not_loaded is what servers before the Rebrickable codes say.
 */
internal fun catalogUnavailable(code: ErrorCode?): Int? = when (code) {
    ErrorCode.REBRICKABLE_KEY_MISSING -> R.string.vm_catalog_key_missing
    ErrorCode.REBRICKABLE_THROTTLED -> R.string.vm_catalog_throttled
    ErrorCode.REBRICKABLE_UNREACHABLE -> R.string.vm_catalog_unreachable
    ErrorCode.CATALOG_NOT_LOADED -> R.string.vm_catalog_not_loaded
    else -> null
}
