package ch.brickinventoryapp.parts.ui.viewmodel

import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.parts.ui.PlPart
import ch.brickinventoryapp.parts.ui.WantedExport
import ch.brickinventoryapp.parts.ui.WantedUiState
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.running
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** The BrickLink wanted list of a build list: condition, creating it, and handing it to the page once. */
internal interface WantedActions {
    /** null: any condition. */
    fun setCondition(condition: Condition?)

    /** Of what [parts] says is missing right now. */
    fun create(parts: List<PlPart>)

    /** The page has saved the files, or the person gave up on it. */
    fun handled()
}

/** The same for the page's own list and for a set's. Lives in the ViewModel's [scope]: a rotation does not end it. */
internal class WantedExporting(private val scope: CoroutineScope, private val export: WantedExport) : WantedActions {
    private val _state = MutableStateFlow(WantedUiState())
    val state: StateFlow<WantedUiState> = _state.asStateFlow()

    override fun setCondition(condition: Condition?) = _state.update { it.copy(condition = condition) }

    override fun create(parts: List<PlPart>) {
        if (_state.value.action.running) return
        _state.update { it.copy(action = Operation.Running, files = null) }
        scope.launch {
            val files = export.files(parts, _state.value.condition)
            _state.update { it.copy(action = Operation.Done, files = files) }
        }
    }

    override fun handled() = _state.update { it.copy(files = null) }
}
