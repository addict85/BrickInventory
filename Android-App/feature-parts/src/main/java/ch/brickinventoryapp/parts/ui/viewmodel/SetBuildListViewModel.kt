package ch.brickinventoryapp.parts.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.collection.MissingPartsRepository
import ch.brickinventoryapp.dataapi.collection.StoredMissing
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.parts.ui.PartListsSource
import ch.brickinventoryapp.parts.ui.PlPart
import ch.brickinventoryapp.parts.ui.ResolvedSet
import ch.brickinventoryapp.parts.ui.SetBuildListUiState
import ch.brickinventoryapp.parts.ui.SetBuildListUiState.Keeping
import ch.brickinventoryapp.parts.ui.WantedExport
import ch.brickinventoryapp.parts.ui.WantedUiState
import ch.brickinventoryapp.parts.ui.asMissing
import ch.brickinventoryapp.parts.ui.normalized
import ch.brickinventoryapp.parts.ui.presentAfter
import ch.brickinventoryapp.parts.ui.screens.buildListsGroups
import ch.brickinventoryapp.parts.ui.withPresent
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.viewmodel.AreaContext
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.pendingInput
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.running
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** What the build list of one set triggers. */
internal interface SetBuildListActions {
    fun refresh()
    fun setPresent(key: PartialKey, present: Int)

    /** The page is left or covered: what still waits for a pause in typing is saved now. */
    fun saveNow()
    fun importParts()
}

/**
 * The build list opened from a set's detail (PartsTarget.PartsList with a set): every row starts complete, minus what
 * was marked missing before, and each reduction is saved with the set. A list composed by hand lives in the
 * [PartListViewModel] of the page without a set, which this one never touches.
 */
@HiltViewModel
public class SetBuildListViewModel @Inject constructor(
    private val area: AreaContext,
    private val source: PartListsSource,
    private val stored: MissingPartsRepository,
    export: WantedExport,
    wanted: SavedStateHandle,
) : ViewModel(), SetBuildListActions {
    private val setNumber: String = normalized(wanted.get<String>(ARG_SET).orEmpty())
    private val _state = MutableStateFlow(SetBuildListUiState(setNumber))
    private val input = pendingInput(area.writes)

    internal val wanted: WantedExporting = WantedExporting(viewModelScope, export)
    public val wantedState: StateFlow<WantedUiState> = this.wanted.state

    // Read once, not on every return to the page: what was typed since would be read over.
    private var opened = false
    public val state: StateFlow<SetBuildListUiState> = _state
        .onStart { if (!opened) refresh() }
        .stateIn(viewModelScope, WHILE_SHOWN, _state.value)

    override fun refresh() {
        opened = true
        _state.update { it.copy(fetch = Load.Loading) }
        viewModelScope.launch { open() }
    }

    private suspend fun open() = coroutineScope {
        val saved = async { stored.load(setNumber) }
        val set = async { source.resolveSetAt(setNumber, area.session.state.value.serverUrl) }
        // Without what is stored nothing is shown: the first change would overwrite it.
        val kept = when (val r = saved.await()) {
            is Outcome.Success -> r.data
            is Outcome.Failure -> return@coroutineScope failed(r)
        }
        when (val r = set.await()) {
            is Outcome.Success -> show(kept, r.data)
            is Outcome.Failure -> failed(r)
        }
    }

    private fun failed(r: Outcome.Failure) = _state.update { it.copy(fetch = loadError(r)) }

    private suspend fun show(kept: StoredMissing, set: ResolvedSet) {
        val rows = if (kept.owned) set.parts.presentAfter(kept.missing) else ownStock(set.parts)
        val groups = withContext(area.compute) { buildListsGroups(rows) }
        val keeping = when {
            !kept.owned -> Keeping.FOREIGN
            !set.complete -> Keeping.INCOMPLETE
            !kept.kept -> Keeping.OLD_SERVER
            else -> Keeping.SAVED
        }
        _state.update { it.copy(name = set.name, fetch = Load.Data(Unit), groups = groups, keeping = keeping) }
        // Rows the list no longer has (a corrected parts list) drop out of the stored one, so the set's count matches.
        if (keeping == Keeping.SAVED && rows.isNotEmpty() && rows.asMissing().total != kept.missing.total) save()
    }

    private suspend fun ownStock(parts: List<PlPart>): List<PlPart> =
        source.withInventory(parts, looseOnly = false, withSubAccounts = false) ?: parts.map { it.copy(present = 0) }.also {
            area.messages.show(area.messages.text(R.string.partslist_owned_error))
        }

    override fun setPresent(key: PartialKey, present: Int) {
        _state.update { it.copy(groups = it.groups.withPresent(key, present)) }
        if (_state.value.keeping == Keeping.SAVED) save()
    }

    private fun save() {
        val missing = _state.value.groups.flatMap { it.parts }.asMissing()
        input.set(setNumber) {
            val r = stored.save(setNumber, missing)
            if (r is Outcome.Failure) area.messages.show(area.messages.messageForSnackbar(r))
        }
    }

    override fun saveNow(): Unit = input.sendNow()

    override fun importParts() {
        if (_state.value.importing.running) return
        _state.update { it.copy(importing = Operation.Running) }
        viewModelScope.launch {
            val r = stored.importParts(setNumber)
            _state.update { it.copy(importing = Operation.Done) }
            if (r is Outcome.Failure) area.messages.show(area.messages.messageForSnackbar(r)) else refresh()
        }
    }

    private companion object {
        /** PartsTarget.PartsList.setNumber */
        const val ARG_SET = "setNumber"
    }
}
