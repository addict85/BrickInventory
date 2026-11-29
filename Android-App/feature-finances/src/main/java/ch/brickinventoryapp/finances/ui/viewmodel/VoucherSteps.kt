package ch.brickinventoryapp.finances.ui.viewmodel

import ch.brickinventoryapp.finances.ui.VoucherConfirmation
import ch.brickinventoryapp.finances.ui.VoucherPdfTarget
import ch.brickinventoryapp.finances.ui.VoucherStep
import ch.brickinventoryapp.model.domain.PlaintextView
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.uistate.Operation
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * The steps that show or destroy money: PDF, export, delete and fetching the plain text. The login
 * is enough (owner's decision) and every step runs at once; a deleted card stays on the server
 * until the snackbar's „undo“ has passed. In the page state, so that leaving forgets the secrets
 * together with the open step; [reveal] uses a fetched plain text.
 */
internal class VoucherSteps(
    private val page: VoucherPage,
    private val reveal: (VoucherStep, PlaintextView) -> Unit,
) {
    private val repo = page.repo
    private val state = page.state
    /** Runs at once; the snackbar offers „undo“ afterwards. */
    fun delete(id: Int) = request(VoucherStep.DELETE, id)

    /** PDF viewer: a ticket from the server; the graph navigates and acknowledges. */
    fun openPdf(id: Int) = request(VoucherStep.PDF, id)
    fun openExport() = request(VoucherStep.EXPORT, null)
    fun pdfAcknowledge() = state.update { it.copy(pdfTarget = null) }

    fun cancel() = state.update { it.copy(confirmation = null) }

    /** A plain-text step with the plain text at hand needs no server. */
    fun request(step: VoucherStep, id: Int?) {
        val clear = id?.let { state.value.plaintext[it] }
        if (clear != null && step in PLAINTEXT_STEPS) return reveal(step, clear)
        run(VoucherConfirmation(step, id))
    }

    /** The step at its route; a rejection closes the step and goes to the snackbar. */
    private fun run(b: VoucherConfirmation) {
        state.update { it.copy(confirmation = b.copy(operation = Operation.Running)) }
        page.scope.launch {
            val error = runStep(b) ?: return@launch
            if (stillOpen(b)) state.update { it.copy(confirmation = null) }
            page.messages.show(page.texts.messageForSnackbar(error))
        }
    }

    /** null means done (or nothing to do without a card). */
    private suspend fun runStep(b: VoucherConfirmation): Outcome.Failure? = when (b.step) {
        VoucherStep.PDF, VoucherStep.EXPORT -> when (val r = repo.pdfRelease(b.id)) {
            is Outcome.Success -> {
                if (stillOpen(b)) state.update { it.copy(confirmation = null, pdfTarget = VoucherPdfTarget(b.id, r.data)) }
                null
            }
            is Outcome.Failure -> r
        }
        VoucherStep.DELETE -> when (val r = repo.deleteVoucher(b.id ?: return null)) {
            is Outcome.Success -> {
                state.update { it.copy(confirmation = null, plaintext = it.plaintext - b.id, pinVisible = it.pinVisible - b.id, deleted = b.id) }
                null
            }
            is Outcome.Failure -> r
        }
        VoucherStep.PIN_SHOW, VoucherStep.NUMBER_COPY, VoucherStep.PIN_COPY -> when (val r = repo.plaintext(b.id ?: return null)) {
            is Outcome.Success -> {
                // Left or cancelled in the meantime: the plain text is not left lying around.
                if (stillOpen(b)) {
                    state.update { it.copy(confirmation = null, plaintext = it.plaintext + (b.id to r.data)) }
                    reveal(b.step, r.data)
                }
                null
            }
            is Outcome.Failure -> r
        }
    }

    private fun stillOpen(b: VoucherConfirmation) =
        state.value.confirmation.let { it != null && it.step == b.step && it.id == b.id }
}

/** Steps the plain text handles; PDF and delete go to the server every time. */
private val PLAINTEXT_STEPS = setOf(VoucherStep.PIN_SHOW, VoucherStep.NUMBER_COPY, VoucherStep.PIN_COPY)
