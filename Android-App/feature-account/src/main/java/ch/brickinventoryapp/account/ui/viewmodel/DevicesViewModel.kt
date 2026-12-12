package ch.brickinventoryapp.account.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.account.ui.DevicesPrompt
import ch.brickinventoryapp.account.ui.DevicesUiState
import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.session.RequestBinding
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.session.SessionRepository
import ch.brickinventoryapp.state.ui.errorMessage
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.running
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * The signed-in devices card: list, the follow-up question and signing a device out. Signing out a
 * device needs only the login, no step-up, so this ViewModel has no gate.
 */
@HiltViewModel
public class DevicesViewModel @Inject constructor(
    private val account: AccountRepository,
    private val messages: MessageChannel,
    private val sessionService: SessionRepository,
    private val binding: RequestBinding = RequestBinding.NONE,
) : ViewModel(), DevicesActions {

    private val _devicesState = MutableStateFlow(DevicesUiState())
    internal val devicesState: StateFlow<DevicesUiState> = _devicesState.refreshingOn(flowOf(Unit)) { loadDevices() }
        .stateIn(viewModelScope, WHILE_SHOWN, _devicesState.value)

    override fun loadDevices() {
        viewModelScope.launch {
            _devicesState.update { it.copy(fetch = Load.Loads, binding = binding.state()) }
            when (val r = account.getTokens()) {
                is Outcome.Success -> _devicesState.update { it.copy(fetch = Load.Data(Unit), devices = r.data) }
                is Outcome.Failure -> _devicesState.update { it.copy(fetch = loadError(r)) }
            }
        }
    }

    /**
     * Opens the confirmation before signing out; [tokenId] null means all others.
     * Without a device recognized as "current", nothing is revoked — otherwise it might
     * hit one's own.
     */
    override fun redeemQuestion(tokenId: String?) {
        val list = _devicesState.value.devices
        if (tokenId == null) {
            if (list.none { it.current }) {
                _devicesState.update { it.copy(fetch = Load.Failure(ErrorClass.UNKNOWN, Message.Resource(R.string.tokens_self_unknown))) }
                return
            }
            if (list.none { !it.current }) {
                messages.show(Message.Resource(R.string.tokens_no_others))
            return
            }
        }
        _devicesState.update { it.copy(prompt = DevicesPrompt(tokenId), fetch = Load.Data(Unit)) }
    }

    override fun relogin() {
        sessionService.logout()
    }

    override fun cancelRedeem(): Unit = _devicesState.update { it.copy(prompt = null) }

    /** „Sign out“ in the follow-up question; a refusal closes it and goes to the snackbar. */
    override fun redeemConfirm() {
        val question = _devicesState.value.prompt ?: return
        if (question.operation.running) return
        _devicesState.update { it.copy(prompt = question.copy(operation = Operation.Running)) }
        viewModelScope.launch {
            val error: Outcome.Failure? = if (question.tokenId != null) {
                when (val r = account.revokeToken(question.tokenId)) {
                    is Outcome.Success -> {
                        // deleted = 0: already gone (another device was faster) — the list is correct again after this.
                        messages.show(Message.Resource(if (r.data > 0) R.string.tokens_revoked else R.string.tokens_already_gone))
                        null
                    }
                    is Outcome.Failure -> r
                }
            } else {
                when (val r = account.endOther()) {
                    is Outcome.Success -> {
                        messages.show(Message.Quantity(R.plurals.tokens_revoked_n, r.data))
                        null
                    }
                    is Outcome.Failure -> r
                }
            }
            _devicesState.update { it.copy(prompt = null) }
            if (error == null) loadDevices() else messages.show(errorMessage(error))
        }
    }
}
