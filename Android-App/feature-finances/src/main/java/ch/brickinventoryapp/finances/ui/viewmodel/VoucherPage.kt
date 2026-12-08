package ch.brickinventoryapp.finances.ui.viewmodel

import ch.brickinventoryapp.dataapi.finances.VouchersRepository
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.finances.ui.VoucherUiState
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.state.ui.StepUpGate
import ch.brickinventoryapp.state.ui.viewmodel.Texts
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow

/**
 * What the voucher page's collaborators share: one state, so that leaving forgets form, secrets
 * and runs together, and the ViewModel's scope, so that nothing outlives the page.
 */
internal class VoucherPage(
    val repo: VouchersRepository,
    val texts: Texts,
    val messages: MessageChannel,
    val state: MutableStateFlow<VoucherUiState>,
    val scope: CoroutineScope,
    val gate: StepUpGate,
) {
    fun report(id: Int) = messages.show(Message.Resource(id))
}
