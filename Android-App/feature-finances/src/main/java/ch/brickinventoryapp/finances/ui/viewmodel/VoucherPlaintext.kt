package ch.brickinventoryapp.finances.ui.viewmodel

import ch.brickinventoryapp.finances.ui.CopyJob
import ch.brickinventoryapp.finances.ui.VoucherStep
import ch.brickinventoryapp.finances.ui.VoucherUiState
import ch.brickinventoryapp.model.domain.PlaintextView
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/**
 * Showing and copying number and PIN. The plain text lies only in the page state and only as long
 * as the page is in the foreground; [request] fetches it through the steps when it is not at hand.
 */
internal class VoucherPlaintext(
    private val state: MutableStateFlow<VoucherUiState>,
    private val request: (VoucherStep, Int) -> Unit,
) {
    /** Hiding happens right away; revealing needs the plain text from the server. */
    fun switchPin(id: Int) {
        if (id in state.value.pinVisible) {
            state.update { it.copy(pinVisible = it.pinVisible - id) }
        } else {
            request(VoucherStep.PIN_SHOW, id)
        }
    }

    /** Number or PIN onto the clipboard; the UI copies and acknowledges. */
    fun copy(id: Int, isNumber: Boolean) = request(if (isNumber) VoucherStep.NUMBER_COPY else VoucherStep.PIN_COPY, id)

    fun copyAcknowledge() = state.update { it.copy(copyTo = null) }

    /** Plain text gone, PINs hidden again — when the app goes into the background. */
    fun forget() = state.update { it.copy(plaintext = emptyMap(), pinVisible = emptySet(), copyTo = null) }

    fun reveal(step: VoucherStep, clear: PlaintextView) {
        when (step) {
            VoucherStep.PIN_SHOW -> state.update { it.copy(pinVisible = it.pinVisible + clear.id) }
            VoucherStep.NUMBER_COPY -> state.update { it.copy(copyTo = CopyJob(clear.number, true)) }
            VoucherStep.PIN_COPY -> clear.pin?.let { pin -> state.update { it.copy(copyTo = CopyJob(pin, false)) } }
            VoucherStep.PDF, VoucherStep.EXPORT, VoucherStep.DELETE -> Unit
        }
    }
}
