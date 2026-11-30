package ch.brickinventoryapp.account.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.account.ui.TrashUiState
import ch.brickinventoryapp.dataapi.collection.SetsRepository
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.errorMessage
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.Operation
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * The trash, as on the web: list, restore, delete one entry for good and empty it.
 * The page asks before the two irreversible actions; the ViewModel only sends.
 */
@HiltViewModel
internal class TrashViewModel @Inject constructor(
    private val sets: SetsRepository.Trash,
    private val stock: StockReconciliation,
    private val messages: MessageChannel,
) : ViewModel() {

    private val _state = MutableStateFlow(TrashUiState())

    /** Fresh on every visit: something deleted elsewhere in the meantime belongs on the list. */
    val state: StateFlow<TrashUiState> = _state.refreshingOn(flowOf(Unit)) { load() }
        .stateIn(viewModelScope, WHILE_SHOWN, _state.value)

    fun load() {
        viewModelScope.launch {
            _state.update { it.copy(fetch = Load.Loads) }
            when (val r = sets.trash()) {
                is Outcome.Success -> _state.update { it.copy(fetch = Load.Data(Unit), entries = r.data) }
                is Outcome.Failure -> _state.update { it.copy(fetch = loadError(r)) }
            }
        }
    }

    fun restore(id: Int) {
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

    fun deleteFinally(id: Int) {
        if (_state.value.busy) return
        _state.update { it.copy(restoring = id) }
        viewModelScope.launch {
            when (val r = sets.deleteFromTrash(id)) {
                is Outcome.Success -> {
                    _state.update { s -> s.copy(entries = s.entries.filterNot { it.id == id }) }
                    messages.show(Message.Resource(R.string.trash_deleted))
                }
                is Outcome.Failure -> messages.show(errorMessage(r))
            }
            _state.update { it.copy(restoring = null) }
        }
    }

    /** Reloads afterwards instead of clearing the list: it then shows what the server really kept. */
    fun empty() {
        if (_state.value.busy) return
        _state.update { it.copy(clear = Operation.Running) }
        viewModelScope.launch {
            when (val r = sets.emptyTrash()) {
                is Outcome.Success -> {
                    messages.show(Message.Resource(R.string.trash_cleared))
                    load()
                }
                is Outcome.Failure -> messages.show(errorMessage(r))
            }
            _state.update { it.copy(clear = Operation.Done) }
        }
    }
}
