package ch.brickinventoryapp.share.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.ShareRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** „Shared with me“: the stored shares and their removal. Also tells setup whether to offer the entry. */
@HiltViewModel
public class ReceivedViewModel @Inject constructor(private val repository: ShareRepository) : ViewModel() {
    public val shares: StateFlow<List<ReceivedShare>> = repository.shares

    /** Ends the guest session at the server and forgets the credential. */
    public fun remove(id: String) {
        viewModelScope.launch { repository.remove(id) }
    }

    /** Ends every received share, as sign-out hands the device over; [then] runs once all are gone. */
    public fun removeAll(then: () -> Unit) {
        viewModelScope.launch {
            for (share in shares.value) repository.remove(share.id)
            then()
        }
    }
}
