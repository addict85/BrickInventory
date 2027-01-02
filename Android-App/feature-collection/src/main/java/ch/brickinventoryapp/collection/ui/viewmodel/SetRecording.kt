package ch.brickinventoryapp.collection.ui.viewmodel

import ch.brickinventoryapp.collection.ui.BarcodeUiState
import ch.brickinventoryapp.collection.ui.CheckPhase
import ch.brickinventoryapp.collection.ui.Entry
import ch.brickinventoryapp.dataapi.collection.SetCreateStep
import ch.brickinventoryapp.dataapi.collection.SetCreator
import ch.brickinventoryapp.dataapi.collection.SetsRepository
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.SetRecorded
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.PageState
import ch.brickinventoryapp.state.ui.viewmodel.Messages
import ch.brickinventoryapp.state.ui.viewmodel.Writes
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.Returned
import kotlinx.coroutines.delay

/**
 * Entering a set into the collection: from the scan dialog or by number. Apart from the scan, because creating
 * already writes and cannot be canceled by a new scan without consequences.
 */
internal class SetRecording(
    private val sets: SetsRepository,
    private val creator: SetCreator,
    private val messages: Messages,
    private val state: PageState<BarcodeUiState>,
    private val check: Entry,
    private val writes: Writes,
) {
    /** The scan dialog's "add": the set number is known from the catalog, so the ordinary call. */
    fun scanned(request: EntryRequest) {
        val setNum = request.setNumber
        state.update { withoutResult(it).copy(add = Operation.Running) }
        writes.launch {
            val storage = request.storageLocation?.trim()?.takeIf { it.isNotEmpty() }
            when (val r = sets.addSet(request.copy(quantity = request.quantity.coerceAtLeast(1), storageLocation = storage))) {
                is Outcome.Success -> if (!r.buffered) {
                    // Saved offline: the outbox reporter gives the notice, with a count.
                    val name = if (r.data.catalogPending) setNum else r.data.name ?: setNum
                    val text = if (r.data.catalogPending) R.string.vm_set_added_no_catalog else R.string.vm_set_added
                    messages.show(messages.text(text, name))
                    supplementStore(r.data)
                }
                is Outcome.Failure -> refused(request, setNum, messages.message(r))
            }
            state.update { it.copy(add = Operation.Done) }
        }
    }

    /**
     * Add a set by number. The server answers „already there“ in the same call (`action = "exists"`), so the
     * check display follows the event stream and closes with the answer, not after a reload.
     */
    fun byNumber(request: EntryRequest) {
        writes.launch {
            val input = request.setNumber.trim()
            val sent = request.copy(setNumber = input, storageLocation = request.storageLocation?.trim()?.takeIf { it.isNotEmpty() })
            // Only for display, reduced to the base variant; it is created with the entered value.
            val sn = if (input.contains("-")) input else "$input-1"
            val shown = check.begin(writing = true)
            val streamed = try {
                streamed(sent, sn, shown)
            } finally {
                shown.done()
            }
            // Without a connection there is no event stream: then the ordinary call, which
            // goes into the outbox, instead of letting the add fail.
            val r = if (streamed is Outcome.Failure && streamed.transient) sets.addSet(sent) else streamed
            when (r) {
                is Outcome.Success -> when {
                    r.buffered -> Unit
                    r.data.present -> state.update { it.copy(foundSet = r.data.number ?: sn) }
                    else -> {
                        val text = when {
                            r.data.catalogPending -> R.string.vm_set_added_no_catalog
                            r.data.created -> R.string.vm_added
                            else -> R.string.vm_updated
                        }
                        messages.show(messages.text(text, if (r.data.catalogPending) r.data.number else r.data.name ?: r.data.number))
                        supplementStore(r.data)
                    }
                }
                is Outcome.Failure -> if (r == Outcome.Failure.Cancelled) {
                    // The stream broke off on the way: the server finishes anyway, and only the list tells whether it
                    // did. The form stays closed, because sending it again would add a second copy.
                    reportFailed(sn, messages.message(r))
                    sets.refreshSets()
                } else {
                    refused(sent, sn, messages.message(r))
                }
            }
        }
    }

    private suspend fun streamed(sent: EntryRequest, sn: String, shown: Entry.Run): Outcome<SetRecorded> {
        shown.show(sn, CheckPhase.STOCK)
        var last: Outcome<SetRecorded> = Outcome.Failure.EmptyResponse()
        creator.create(sent).collect { step ->
            when (step) {
                is SetCreateStep.MasterData -> shown.show(step.name ?: sn, CheckPhase.CREATE_MASTER_DATA)
                SetCreateStep.Image -> shown.show(sn, CheckPhase.CREATE_IMAGE)
                SetCreateStep.FastDone -> shown.show(sn, CheckPhase.CREATE_COMPLETION)
                is SetCreateStep.Done -> last = Outcome.Success(step.outcome)
                SetCreateStep.NoConnection -> last = Outcome.Failure.Network()
                is SetCreateStep.Failure ->
                    last = if (step.message.isBlank()) Outcome.Failure.Cancelled else Outcome.Failure.Refusal(step.message)
            }
        }
        return last
    }

    /**
     * In the store the set already has its number and quantity; name, image and prices
     * are known only to the server. The server knows the image address right away, so fetch
     * at once for the tile; if its supplement job is still pending, fetch again after it.
     */
    private fun supplementStore(response: SetRecorded) {
        writes.launch {
            sets.refreshSets()
            if (response.supplementPending) {
                delay(SUPPLEMENT_AFTER_MS)
                sets.refreshSets()
            }
        }
    }

    /** A refused entry goes back into the form, with the reason. */
    private fun refused(request: EntryRequest, setNumber: String, reason: String?) {
        val text = reportFailed(setNumber, reason)
        state.update { it.copy(requestManualEntry = true, returned = Returned(request, text)) }
    }

    /**
     * Names the set number and the reason, as a message too: whoever has left the page meanwhile would otherwise
     * learn of it only on returning.
     */
    private fun reportFailed(setNumber: String, reason: String?): String {
        val text = messages.text(R.string.vm_add_failed, setNumber, reason ?: messages.text(R.string.pdfexp_unknown_error))
        messages.show(text)
        return text
    }
}

/** The scan dialog closed: its values go, the source stays for the next scan. */
internal fun withoutResult(b: BarcodeUiState): BarcodeUiState = b.copy(
    result = null, setName = null, imageUrl = null, imageLocal = null, year = null,
    pieces = null, theme = null, minifigs = null, add = Operation.Done, uncertain = false, ownershipQuantity = 0
)

/** The job starts right away, in the event stream after one minute. */
private const val SUPPLEMENT_AFTER_MS = 70_000L
