package ch.brickinventoryapp.account.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.account.ui.PasskeysUiState
import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.model.trust.RpIdFinding
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.ui.StepUpGate
import ch.brickinventoryapp.state.ui.confirmWithPasskey
import ch.brickinventoryapp.state.ui.errorMessage
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.passkeyFailureMessage
import ch.brickinventoryapp.state.ui.stepUpKind
import ch.brickinventoryapp.state.ui.stepUpRefusal
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.PasskeyAnswer
import ch.brickinventoryapp.uistate.PasskeyAsk
import ch.brickinventoryapp.uistate.StepUpPrompt
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import javax.inject.Inject

/** The passkeys card: list, adding one on this device and removal, each change after a fresh proof. */
@HiltViewModel
public class PasskeysViewModel @Inject constructor(
    private val account: AccountRepository,
    private val messages: MessageChannel,
    private val session: Session,
    private val passkeyOrigin: PasskeyOrigin,
) : ViewModel(), PasskeysActions, StepUpActions {

    private val _passkeysState = MutableStateFlow(PasskeysUiState())
    internal val passkeysState: StateFlow<PasskeysUiState> = _passkeysState.refreshingOn(flowOf(Unit)) { loadPasskeys() }
        .stateIn(viewModelScope, WHILE_SHOWN, _passkeysState.value)

    private val gate = StepUpGate(viewModelScope) { account.stepUpKind() }

    /** The open step-up dialog; null = none. */
    internal val stepUp: StateFlow<StepUpPrompt?> = gate.prompt

    override fun loadPasskeys() {
        viewModelScope.launch {
            _passkeysState.update { it.copy(fetch = Load.Loading) }
            when (val r = account.getPasskeys()) {
                is Outcome.Success -> _passkeysState.update {
                    it.copy(fetch = Load.Data(Unit), available = r.data.available, passkeys = r.data.passkeys)
                }
                is Outcome.Failure -> _passkeysState.update { it.copy(fetch = loadError(r)) }
            }
        }
    }

    override fun removePasskeyQuestion(id: Int) {
        val passkey = _passkeysState.value.passkeys.firstOrNull { it.id == id } ?: return
        _passkeysState.update { it.copy(removing = passkey) }
    }

    override fun cancelPasskeyRemoval(): Unit = _passkeysState.update { it.copy(removing = null) }

    /**
     * A passkey is a login of its own: removing one always takes a fresh proof (owner rule,
     * server requireStepUp), so the dialog comes before the request, not after a refusal.
     */
    override fun removePasskeyConfirm() {
        val passkey = _passkeysState.value.removing ?: return
        _passkeysState.update { it.copy(removing = null) }
        gate.run(asked = true) { proof ->
            when (val r = account.deletePasskey(passkey.id, proof)) {
                is Outcome.Success -> {
                    messages.show(Message.Resource(if (r.data > 0) R.string.passkeys_removed else R.string.passkeys_already_gone))
                    loadPasskeys()
                    null
                }
                is Outcome.Failure -> {
                    if (!stepUpRefusal(r)) messages.show(errorMessage(r))
                    r
                }
            }
        }
    }

    /**
     * The proof comes first, as for removing: a passkey is a lasting login. The options must name the configured
     * server, so a server the app was redirected to cannot have a passkey made for another domain.
     */
    override fun addPasskey(create: PasskeyCreate, name: String) {
        gate.run(asked = true) { proof ->
            when (val r = account.passkeyRegisterOptions(proof)) {
                is Outcome.Success -> {
                    register(r.data, create, name)
                    null
                }
                is Outcome.Failure -> {
                    if (!stepUpRefusal(r)) messages.show(errorMessage(r))
                    r
                }
            }
        }
    }

    private suspend fun register(options: JsonObject, create: PasskeyCreate, name: String) {
        val server = session.state.value.serverUrl
        val foreign = when (passkeyOrigin.check(options, server)) {
            RpIdFinding.MATCHES -> null
            RpIdFinding.MISSING -> Message.Resource(R.string.login_passkey_rpid_missing)
            RpIdFinding.FOREIGN -> Message.Resource(R.string.login_passkey_rpid_foreign, listOf(passkeyOrigin.host(server)))
        }
        if (foreign != null) {
            messages.show(foreign)
            return
        }
        when (val a = create.create(options.toString())) {
            is PasskeyAnswer.Response -> when (val r = account.registerPasskey(a.json, name)) {
                is Outcome.Success -> {
                    messages.show(Message.Resource(R.string.passkeys_added, listOf(r.data)))
                    loadPasskeys()
                }
                is Outcome.Failure -> messages.show(errorMessage(r))
            }
            PasskeyAnswer.Cancelled -> Unit
            PasskeyAnswer.NoPasskey -> messages.show(Message.Resource(R.string.login_passkey_error))
            is PasskeyAnswer.Failure -> messages.show(passkeyFailureMessage(a.reason))
        }
    }

    override fun stepUpConfirm(value: String): Unit = gate.confirm(value)

    override fun stepUpCancel(): Unit = gate.cancel()

    override fun stepUpPasskey(ask: PasskeyAsk): Unit = gate.confirmWithPasskey(account, session, ask, passkeyOrigin)
}
