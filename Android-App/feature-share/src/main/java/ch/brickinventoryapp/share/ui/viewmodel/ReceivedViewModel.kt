package ch.brickinventoryapp.share.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.state.ui.viewmodel.DeletionMark
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/** „Shared with me“: the stored shares and their removal. Also tells setup whether to offer the entry. */
@HiltViewModel
public class ReceivedViewModel @Inject constructor(private val repository: ShareRepository) : ViewModel() {

    /**
     * A share removed from the list waits for its snackbar: removing ends the guest session for good, opening it
     * again needs the invitation link and a new code. Until the snackbar ends, „undo“ costs nothing.
     */
    public val removal: DeletionMark<ReceivedShare> = DeletionMark(viewModelScope) { repository.remove(it.id) }

    public val shares: StateFlow<List<ReceivedShare>> =
        combine(repository.shares, removal.value) { list, gone -> list.filterNot { it.id == gone?.id } }
            .stateIn(viewModelScope, SharingStarted.Eagerly, repository.shares.value)

    /** Ends the guest session at the server and forgets the credential; for the open share, which leaves its page. */
    public fun remove(id: String) {
        viewModelScope.launch { repository.remove(id) }
    }

    /** From the list: the row leaves at once, the snackbar offers „undo“. */
    public fun removeReserve(id: String) {
        repository.shares.value.firstOrNull { it.id == id }?.let(removal::reserve)
    }
}
