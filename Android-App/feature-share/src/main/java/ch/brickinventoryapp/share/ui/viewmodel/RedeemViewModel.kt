package ch.brickinventoryapp.share.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.navigation.toRoute
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.share.ui.ShareLinks
import ch.brickinventoryapp.share.ui.ShareTarget
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Where the code step stands. [confirmed]: the id of the stored share, the graph opens it. */
public data class RedeemUiState(
    val host: String,
    val codeSent: Boolean = false,
    val busy: Boolean = false,
    val problem: ShareProblem? = null,
    val confirmed: String? = null,
)

/**
 * The code step of a share link: request the mail (POST /share/open), then confirm the code. Nothing is sent before
 * the guest taps: opening the link alone must not mail anyone.
 */
@HiltViewModel
public class RedeemViewModel @Inject constructor(
    private val shares: ShareRepository,
    links: ShareLinks,
    saved: SavedStateHandle,
) : ViewModel() {
    // Taken once: the ViewModel outlives rotation, and after process death the step says to open the link again.
    private val link = links.take(saved.toRoute<ShareTarget.Redeem>().linkId)
    private val _state = MutableStateFlow(
        RedeemUiState(host = link?.host.orEmpty(), problem = ShareProblem.LinkLost.takeIf { link == null }),
    )
    public val state: StateFlow<RedeemUiState> = _state.asStateFlow()

    init {
        // A link confirmed before opens its share; another code mail would only bother the invited person.
        link?.let { l -> viewModelScope.launch { shares.find(l.host, l.token)?.let { id -> _state.update { it.copy(confirmed = id) } } } }
    }

    public fun requestCode() {
        val link = link ?: return
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, problem = null) }
        viewModelScope.launch {
            val r = shares.requestCode(link.host, link.fp, link.token)
            _state.update { it.copy(busy = false, codeSent = it.codeSent || r is ShareResult.Ok, problem = r.problem()) }
        }
    }

    public fun confirm(code: String) {
        val link = link ?: return
        if (_state.value.busy || code.isBlank()) return
        _state.update { it.copy(busy = true, problem = null) }
        viewModelScope.launch {
            when (val r = shares.confirm(link.host, link.fp, link.token, code)) {
                is ShareResult.Ok -> _state.update { it.copy(busy = false, confirmed = r.value.id) }
                else -> _state.update { it.copy(busy = false, problem = r.problem()) }
            }
        }
    }
}
