package ch.brickinventoryapp.collection.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.collection.ui.SetDetailUiState
import ch.brickinventoryapp.dataapi.collection.SetFilesRepository
import ch.brickinventoryapp.dataapi.collection.SetsRepository
import ch.brickinventoryapp.model.domain.AlarmDirection
import ch.brickinventoryapp.model.domain.AlarmInput
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.file.FileReader
import ch.brickinventoryapp.model.file.FileRef
import ch.brickinventoryapp.model.file.Read
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.ui.viewmodel.AreaContext
import ch.brickinventoryapp.state.ui.viewmodel.DeletionMark
import ch.brickinventoryapp.state.ui.viewmodel.FilterChoice
import ch.brickinventoryapp.state.ui.viewmodel.Messages
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * How large an instruction manual may be — the same value as `limits.fileSize` in
 * `src/http/fileUpload.ts`. The app must know the limit before it sends 80 MB over
 * the mobile network.
 */
internal const val INSTRUCTION_MAX_BYTES = 50L * 1024 * 1024

/**
 * The types the server accepts (`src/http/fileUpload.ts`). It
 * derives the file extension from them; the app already filters the selection.
 */
internal val INSTRUCTION_TYPES = arrayOf("application/pdf", "image/jpeg", "image/png")

/**
 * The detail view of a set. The set number comes from the [SavedStateHandle], so after process death the
 * same set opens again.
 */
@HiltViewModel
public class SetDetailViewModel @Inject constructor(
    area: AreaContext,
    private val sets: SetsRepository,
    private val sources: SetDetailSources,
    private val files: SetFilesRepository,
    private val reader: FileReader,
    wanted: SavedStateHandle,
) : ViewModel(), FilterChoice by area.filter, SetDetailActions {
    private val session: Session = area.session
    private val filter: FilterChoice = area.filter
    private val messages: Messages = area.messages

    public val state: StateFlow<AppUiState> = session.state

    /** From the route set_detail/{setNumber}. */
    public val setNumber: String = wanted[ARG_SET] ?: ""

    private val _setDetailState = MutableStateFlow(SetDetailUiState())

    /** Each section asks on its own; a newer request of a section cancels its running fetch. */
    private val requests = MutableSharedFlow<Section>(extraBufferCapacity = Section.entries.size * 2)

    /**
     * An own instruction marked for removal: it leaves the list at once and the server learns of it only when its
     * snackbar ends without „undo“. The server keeps no trash for uploads, so undo must not need a way back there.
     */
    public val instructionDelete: DeletionMark<ReservedInstruction> = DeletionMark(viewModelScope) { removeInstruction(it) }

    /**
     * Everything on showing, and again when this set changes in the store — here or elsewhere —
     * because detail and purchases are then no longer valid. Only while the detail is shown.
     */
    public val setDetailState: StateFlow<SetDetailUiState> = channelFlow {
        if (setNumber.isNotBlank()) {
            for (s in Section.entries) launch {
                requests.onStart { emit(s) }.filter { it == s }.collectLatest { fetch(s) }
            }
        }
        launch {
            sets.observeSet(setNumber).drop(1).collect {
                if (_setDetailState.value.setDetail != null) {
                    requests.emit(Section.DETAIL)
                    requests.emit(Section.PURCHASES)
                }
            }
        }
        combine(_setDetailState, instructionDelete.value) { st, gone -> withoutInstruction(st, gone) }.collect { send(it) }
    }.stateIn(viewModelScope, WHILE_SHOWN, SetDetailUiState())

    /**
     * This set, as the gallery shows it from the store: the tile stands there until the
     * detail is loaded. From the same source instead of from the gallery's ViewModel.
     */
    public val preview: StateFlow<SetView?> = sets.observeSet(setNumber)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(PREVIEW_HOLD_MS), null)

    // Quantity, storage location and alert wait out the debounce period; the jobs run in the
    // ViewModel's scope and so survive navigating back.
    private var storageJob: Job? = null
    private val alarmInput = sources.alarmInput(
        scope = viewModelScope,
        report = { messages.show(it) },
        describe = { messages.messageForSnackbar(it) },
        saved = { sn -> if (sn == setNumber) loadPriceAlerts() },
    )

    /** Fetch everything the view shows anew: „Erneut versuchen“. */
    override fun refresh() {
        Section.entries.forEach { requests.tryEmit(it) }
    }

    private fun loadDetail() = requests.tryEmit(Section.DETAIL)
    private fun loadPriceAlerts() = requests.tryEmit(Section.ALERTS)

    private suspend fun fetch(section: Section) = when (section) {
        // The suggestions for the storage location field belong to the set's owner, not the viewer.
        Section.DETAIL -> sources.detail(setNumber, _setDetailState, filter::loadLocationStock)
        Section.PRICE -> sources.price(setNumber, _setDetailState)
        Section.HISTORY -> sources.history(setNumber, _setDetailState)
        Section.PURCHASES -> sources.purchases(setNumber, _setDetailState)
        Section.ALERTS -> sources.priceAlerts(setNumber, _setDetailState)
    }

    override fun setPriceAlert(setNumber: String, direction: AlarmDirection, raw: String, condition: Condition): Unit =
        alarmInput.set(setNumber, direction, raw, condition)

    /**
     * Change the quantity. The new number appears in the view right away; the other
     * stock views follow the store, into which the repository writes it.
     */
    public fun setQuantity(setNumber: String, quantity: Int, purchasePrice: Money? = null, condition: Condition? = null): Unit =
        changeQuantity(setNumber) { sets.setQuantity(setNumber, quantity, purchasePrice, condition) }

    /** The slider: one step, so that simultaneous clicks on two devices add up. */
    override fun changeQuantityBy(setNumber: String, step: Int): Unit =
        changeQuantity(setNumber) { sets.changeQuantityBy(setNumber, step) }

    private fun changeQuantity(setNumber: String, call: suspend () -> Outcome<Int?>) {
        viewModelScope.launch {
            when (val r = call()) {
                is Outcome.Success -> {
                    r.data?.let { real ->
                        _setDetailState.update { st ->
                            if (st.setDetail?.setNumber == setNumber) {
                                st.copy(setDetail = st.setDetail.copy(quantity = real))
                            } else {
                                st
                            }
                        }
                    }
                }
                is Outcome.Failure -> messages.show(messages.messageForSnackbar(r)?.let { messages.text(R.string.vm_error, it) })
            }
        }
    }

    /** The set's storage location, debounced; what counts is the normalized location from the response. */
    override fun setSetLocation(setNumber: String, location: String) {
        storageJob?.cancel()
        storageJob = viewModelScope.launch {
            delay(AlarmInput.QUIET_MS)
            when (val r = sets.setSetStorage(setNumber, location)) {
                is Outcome.Success -> Unit
                is Outcome.Failure -> messages.show(messages.messageForSnackbar(r))
            }
        }
    }

    override fun loadInstructionHigh(setNumber: String, file: FileRef) {
        viewModelScope.launch {
            val read = reader.readAtMost(file, INSTRUCTION_MAX_BYTES)
            if (read == Read.ToLarge) {
                messages.show(messages.text(R.string.csv_upload_too_big, INSTRUCTION_MAX_BYTES / 1024 / 1024))
                return@launch
            }
            val type = (read as? Read.Content)?.type
            if (read !is Read.Content || type == null) {
                messages.show(messages.text(R.string.csv_upload_unreadable))
                return@launch
            }
            if (type !in INSTRUCTION_TYPES) {
                messages.show(messages.text(R.string.instr_upload_wrong_type))
                return@launch
            }
            val bytes = read.bytes
            val name = reader.name(file) ?: "anleitung"
            when (val r = files.uploadInstruction(setNumber, name, type, bytes, name)) {
                is Outcome.Success -> {
                    messages.show(messages.text(R.string.instr_upload_done))
                    loadDetail()
                }
                is Outcome.Failure -> messages.show(messages.messageForSnackbar(r))
            }
        }
    }

    override fun deleteInstruction(setNumber: String, instrId: Int) {
        val title = _setDetailState.value.setDetail?.instructions?.firstOrNull { it.id == instrId && it.isManual }?.description
        instructionDelete.reserve(ReservedInstruction(setNumber, instrId, title))
    }

    private suspend fun removeInstruction(marked: ReservedInstruction) {
        when (val r = files.deleteInstructionNow(marked.setNumber, marked.id)) {
            is Outcome.Success -> loadDetail()
            is Outcome.Failure -> messages.show(messages.messageForSnackbar(r))
        }
    }

    /** An own upload waiting for its snackbar; [title] is what the snackbar names. */
    public data class ReservedInstruction(val setNumber: String, val id: Int, val title: String?)

    private enum class Section { DETAIL, PRICE, HISTORY, PURCHASES, ALERTS }

    private companion object {
        const val ARG_SET = "setNumber"
    }
}

/** The preview stays subscribed this long after the last observer (rotating the device). */
private const val PREVIEW_HOLD_MS = 5_000L

/** The detail without the instruction that waits for „undo“; the server's own manuals share ids, so only uploads. */
internal fun withoutInstruction(state: SetDetailUiState, gone: SetDetailViewModel.ReservedInstruction?): SetDetailUiState {
    val detail = state.setDetail ?: return state
    if (gone == null || detail.setNumber != gone.setNumber) return state
    val kept = detail.instructions.filterNot { it.isManual && it.id == gone.id }
    return if (kept.size == detail.instructions.size) state else state.copy(setDetail = detail.copy(instructions = kept))
}
