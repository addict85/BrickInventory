package ch.brickinventoryapp.share.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.state.ui.viewmodel.DeletionMark
import ch.brickinventoryapp.state.ui.viewmodel.PendingDeletions
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import javax.inject.Inject

/** „Shared with me“: the stored shares and their removal. Also tells setup whether to offer the entry. */
@HiltViewModel
public class ReceivedViewModel @Inject constructor(
    private val repository: ShareRepository,
    pending: PendingDeletions,
) : ViewModel() {

    /**
     * A removed share waits for its snackbar: removing ends the guest session for good, opening it again needs the
     * invitation link and a new code. Shared across pages, so an open share marked on its own page offers „undo“
     * on the list it leaves for.
     */
    public val removal: DeletionMark<ReceivedShare> = pending.mark(REMOVAL, viewModelScope) { repository.remove(it.id) }

    public val shares: StateFlow<List<ReceivedShare>> =
        combine(repository.shares, removal.value) { list, gone -> list.filterNot { it.id == gone?.id } }
            .stateIn(viewModelScope, WHILE_SHOWN, repository.shares.value)

    /** From the list or the open share: the row leaves at once, the list's snackbar offers „undo“. */
    public fun removeReserve(id: String) {
        repository.shares.value.firstOrNull { it.id == id }?.let(removal::reserve)
    }

    private companion object {
        const val REMOVAL = "received-share"
    }
}
