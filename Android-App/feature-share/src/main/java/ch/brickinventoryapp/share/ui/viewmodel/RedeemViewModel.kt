package ch.brickinventoryapp.share.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.navigation.toRoute
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.model.address.isLocalAddress
import ch.brickinventoryapp.model.trust.Transcript
import ch.brickinventoryapp.model.trust.fingerprintStart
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
    /** The start of the link's root while it waits to be typed in; null once it counts (or the link has none). */
    val pinStart: String? = null,
    /** How the last check code fitted; null before the first try. */
    val pinCheck: Transcript? = null,
    /**
     * The link's server is the account's own, a known share's, or one the guest said yes to; false: it is named as a
     * foreign server first and nothing is sent; null while that is being looked up.
     */
    val hostTrusted: Boolean? = true,
) {
    /** The host is this device or a private network: the screen says so beside the address. */
    val local: Boolean get() = isLocalAddress(host)
}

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
        RedeemUiState(
            host = link?.host.orEmpty(),
            problem = ShareProblem.LinkLost.takeIf { link == null },
            hostTrusted = null,
        ),
    )
    public val state: StateFlow<RedeemUiState> = _state.asStateFlow()

    /** The share token; a handoff link learns it on the first tap, the server gives it out only once. */
    private var token: String? = link?.token?.takeUnless { link.handoff }

    init {
        link?.let { l ->
            viewModelScope.launch {
                val known = shares.hostKnown(l.host)
                _state.update { it.copy(hostTrusted = it.hostTrusted == true || known) }
            }
        }
        // A link confirmed before opens its share; another code mail would only bother the invited person.
        val known = token
        if (link != null && known != null) {
            viewModelScope.launch { shares.find(link.host, known)?.let { id -> _state.update { it.copy(confirmed = id) } } }
        }
        link?.fp?.let { fp ->
            viewModelScope.launch { if (shares.pinPending(link.host, fp)) _state.update { it.copy(pinStart = fingerprintStart(fp)) } }
        }
    }

    /** The check code of the link's root, from a second source; until it fits, the code step sends nothing. */
    public fun typePin(input: String) {
        val link = link ?: return
        val fp = link.fp ?: return
        if (shares.typePin(link.host, fp, input)) {
            _state.update { it.copy(pinStart = null, pinCheck = null) }
        } else {
            _state.update { it.copy(pinCheck = Transcript.of(input, fp)) }
        }
    }

    /** The guest's yes to the foreign server the link names; only then may the code step send anything there. */
    public fun trustHost() {
        val link = link ?: return
        _state.update { it.copy(hostTrusted = true) }
        viewModelScope.launch { shares.trustHost(link.host) }
    }

    public fun requestCode() {
        val link = link ?: return
        if (_state.value.busy || _state.value.hostTrusted != true) return
        _state.update { it.copy(busy = true, problem = null) }
        viewModelScope.launch {
            val t = token ?: when (val h = shares.redeemHandoff(link.host, link.fp, link.token)) {
                is ShareResult.Ok -> h.value.also { token = it }
                else -> return@launch _state.update { it.copy(busy = false, problem = h.problem()) }
            }
            // Confirmed before on this device: open it instead of mailing another code.
            shares.find(link.host, t)?.let { id -> return@launch _state.update { it.copy(busy = false, confirmed = id) } }
            val r = shares.requestCode(link.host, link.fp, t)
            _state.update { it.copy(busy = false, codeSent = it.codeSent || r is ShareResult.Ok, problem = r.problem()) }
        }
    }

    public fun confirm(code: String) {
        val link = link ?: return
        val token = token ?: return
        if (_state.value.busy || code.isBlank()) return
        _state.update { it.copy(busy = true, problem = null) }
        viewModelScope.launch {
            when (val r = shares.confirm(link.host, link.fp, token, code)) {
                is ShareResult.Ok -> _state.update { it.copy(busy = false, confirmed = r.value.id) }
                else -> _state.update { it.copy(busy = false, problem = r.problem()) }
            }
        }
    }
}
