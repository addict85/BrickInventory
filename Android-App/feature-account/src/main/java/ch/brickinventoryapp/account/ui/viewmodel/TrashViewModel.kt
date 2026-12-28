package ch.brickinventoryapp.account.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.account.ui.TrashUiState
import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.collection.SetsRepository
import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.ui.StepUpGate
import ch.brickinventoryapp.state.ui.confirmWithPasskey
import ch.brickinventoryapp.state.ui.errorMessage
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.stepUpKind
import ch.brickinventoryapp.state.ui.stepUpRefusal
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.PasskeyAsk
import ch.brickinventoryapp.uistate.StepUpPrompt
import ch.brickinventoryapp.uistate.running
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * The trash, as on the web: list, restore, delete one entry for good and empty it.
 * The page asks before the irreversible actions; they also take a step-up proof once the
 * server asks for it (a stolen session must not destroy what only a backup brings back).
 */
@HiltViewModel
public class TrashViewModel @Inject constructor(
    private val sets: SetsRepository.Trash,
    private val stock: StockReconciliation,
    private val messages: MessageChannel,
    private val account: AccountRepository,
    private val session: Session,
    private val passkeyOrigin: PasskeyOrigin,
) : ViewModel(), StepUpActions {

    private val _state = MutableStateFlow(TrashUiState())

    /** Fresh on every visit: something deleted elsewhere in the meantime belongs on the list. */
    internal val state: StateFlow<TrashUiState> = _state.refreshingOn(flowOf(Unit)) { load() }
        .stateIn(viewModelScope, WHILE_SHOWN, _state.value)

    /**
     * Sent without a proof first: a server of an earlier version does not ask for one, and asking
     * for a password nobody needs would only train a reflex.
     */
    private val gate = StepUpGate(viewModelScope) { account.stepUpKind() }

    /** The open step-up dialog of an irreversible deletion; null = none. */
    internal val stepUp: StateFlow<StepUpPrompt?> = gate.prompt

    /** Only whether a bulk step runs: the account page's card must not load the whole trash for it. */
    public val clearing: StateFlow<Boolean> = _state.map { it.clear.running }
        .stateIn(viewModelScope, WHILE_SHOWN, false)

    public fun load() {
        viewModelScope.launch {
            _state.update { it.copy(fetch = Load.Loading) }
            when (val r = sets.trash()) {
                is Outcome.Success -> _state.update { it.copy(fetch = Load.Data(Unit), entries = r.data) }
                is Outcome.Failure -> _state.update { it.copy(fetch = loadError(r)) }
            }
        }
    }

    public fun restore(id: Int) {
        if (_state.value.busy) return
        _state.update { it.copy(restoring = id) }
        viewModelScope.launch {
            when (val r = sets.restoreFromTrash(id)) {
                is Outcome.Success -> {
                    _state.update { s -> s.copy(entries = s.entries.filterNot { it.id == id }) }
                    messages.show(Message.Resource(R.string.trash_restored))
                    // The item is back on the server; without fetching it showed only after the next pull.
                    stock.stock()
                }
                is Outcome.Failure -> messages.show(errorMessage(r))
            }
            _state.update { it.copy(restoring = null) }
        }
    }

    /** Through the gate like the bulk steps: the server wants the proof here too. */
    public fun deleteFinally(id: Int) {
        if (_state.value.busy || gate.open) return
        _state.update { it.copy(restoring = id) }
        gate.run(asked = false) { proof ->
            val refusal = when (val r = sets.deleteFromTrash(id, proof)) {
                is Outcome.Success -> {
                    _state.update { s -> s.copy(entries = s.entries.filterNot { it.id == id }) }
                    messages.show(Message.Resource(R.string.trash_deleted))
                    null
                }
                is Outcome.Failure -> r
            }
            if (refusal == null || !stepUpRefusal(refusal)) {
                refusal?.let { messages.show(errorMessage(it)) }
                _state.update { it.copy(restoring = null) }
            }
            refusal
        }
    }

    /**
     * Everything own into the trash, as the web's „Alle meine Daten löschen“: restorable for 30 days.
     * The local stock is fetched again at once.
     */
    public fun deleteOwnInventory(): Unit = bulk { proof ->
        when (val r = sets.deleteOwnInventory(proof)) {
            is Outcome.Success -> {
                messages.show(Message.Quantity(R.plurals.data_deleted, r.data))
                stock.stock()
                null
            }
            is Outcome.Failure -> r
        }
    }

    /** Reloads afterwards instead of clearing the list: it then shows what the server really kept. */
    public fun empty(): Unit = bulk { proof ->
        when (val r = sets.emptyTrash(proof)) {
            is Outcome.Success -> {
                messages.show(Message.Resource(R.string.trash_cleared))
                load()
                null
            }
            is Outcome.Failure -> r
        }
    }

    /**
     * One bulk step through the gate. A step-up refusal is the dialog's business, not an error
     * message; [TrashUiState.clear] runs until the step is done or the dialog is cancelled.
     */
    private fun bulk(step: suspend (StepUpProof) -> Outcome.Failure?) {
        if (_state.value.busy || gate.open) return
        _state.update { it.copy(clear = Operation.Running) }
        gate.run(asked = false) { proof ->
            val refusal = step(proof)
            if (refusal == null || !stepUpRefusal(refusal)) {
                refusal?.let { messages.show(errorMessage(it)) }
                _state.update { it.copy(clear = Operation.Done) }
            }
            refusal
        }
    }

    override fun stepUpConfirm(value: String): Unit = gate.confirm(value)

    override fun stepUpCancel() {
        gate.cancel()
        _state.update { it.copy(clear = Operation.Done, restoring = null) }
    }

    override fun stepUpPasskey(ask: PasskeyAsk): Unit = gate.confirmWithPasskey(account, session, ask, passkeyOrigin)
}
