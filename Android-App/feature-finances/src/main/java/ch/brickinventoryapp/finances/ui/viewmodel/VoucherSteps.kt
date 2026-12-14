package ch.brickinventoryapp.finances.ui.viewmodel

import ch.brickinventoryapp.finances.ui.VoucherConfirmation
import ch.brickinventoryapp.finances.ui.VoucherPdfTarget
import ch.brickinventoryapp.finances.ui.VoucherStep
import ch.brickinventoryapp.model.domain.PlaintextView
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.state.ui.stepUpRefusal
import ch.brickinventoryapp.uistate.Operation
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * The steps that show or destroy money: PDF, export, delete and fetching the plain text. Revealing needs a proof once
 * per window (device key, passkey, password or code; server: revealRelease.ts), deleting only the login: the snackbar's
 * „undo“ brings the card back. In the page state, so that leaving forgets the secrets together with the open step;
 * [reveal] uses a fetched plain text.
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

    /**
     * The step at its route; a rejection closes the step and goes to the snackbar. A refusal for want of a proof opens
     * the gate's dialog instead, which repeats the step with the proof.
     */
    private fun run(b: VoucherConfirmation) {
        state.update { it.copy(confirmation = b.copy(operation = Operation.Running)) }
        if (b.step == VoucherStep.DELETE) {
            page.scope.launch { runStep(b, StepUpProof())?.let { failed(b, it) } }
            return
        }
        page.gate.run(asked = false) { proof ->
            runStep(b, proof)?.also { if (!stepUpRefusal(it)) failed(b, it) }
        }
    }

    private fun failed(b: VoucherConfirmation, error: Outcome.Failure) {
        if (stillOpen(b)) state.update { it.copy(confirmation = null) }
        page.messages.show(page.texts.messageForSnackbar(error))
    }

    /** null means done (or nothing to do without a card). */
    private suspend fun runStep(b: VoucherConfirmation, proof: StepUpProof): Outcome.Failure? = when (b.step) {
        VoucherStep.PDF, VoucherStep.EXPORT -> when (val r = repo.pdfRelease(b.id, proof)) {
            is Outcome.Success -> {
                if (stillOpen(b)) state.update { it.copy(confirmation = null, pdfTarget = VoucherPdfTarget(b.id, r.data)) }
                null
            }
            is Outcome.Failure -> r
        }
        VoucherStep.DELETE -> when (val r = repo.deleteVoucher(b.id ?: return null)) {
            is Outcome.Success -> {
                state.update {
                    it.copy(
                        confirmation = null,
                        plaintext = it.plaintext - b.id,
                        pinVisible = it.pinVisible - b.id,
                        deleted = b.id
                    )
                }
                null
            }
            is Outcome.Failure -> r
        }
        VoucherStep.PIN_SHOW, VoucherStep.NUMBER_COPY, VoucherStep.PIN_COPY -> when (val r = repo.plaintext(b.id ?: return null, proof)) {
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
