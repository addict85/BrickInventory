package ch.brickinventoryapp.collection.ui

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * The visible check before entering a set. Every scan and every entry shows it through its own [Run]: the display
 * belongs to the latest one, so an entry sent to the background neither brings it back nor clears the next one's.
 */
internal class Entry {
    private val _state = MutableStateFlow(EntryUiState())
    val state: StateFlow<EntryUiState> = _state.asStateFlow()
    private var current: Run? = null

    /** [writing]: the set is already being created, so leaving the display stops nothing. */
    fun begin(writing: Boolean): Run = Run(writing).also { current = it }

    /** Takes the display away from whoever shows it; its later steps stay unseen. */
    fun dismiss() {
        current = null
        _state.value = EntryUiState()
    }

    inner class Run(private val writing: Boolean) {
        fun show(identifier: String, phase: CheckPhase) {
            if (current === this) _state.value = EntryUiState(check = CheckStep(identifier, phase, writing))
        }

        fun done() {
            if (current === this) dismiss()
        }
    }
}
