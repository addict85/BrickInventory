package ch.brickinventoryapp.account.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.account.ui.SecondFactorUiState
import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.model.util.otpauthAddress
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.ui.StepUpGate
import ch.brickinventoryapp.state.ui.confirmWithPasskey
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.stepUpKind
import ch.brickinventoryapp.state.ui.stepUpRefusal
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.PasskeyAsk
import ch.brickinventoryapp.uistate.StepUpKind
import ch.brickinventoryapp.uistate.StepUpPrompt
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * The second factor: status, setup, confirmation, new codes, switching off. Its own ViewModel because
 * the mandatory setup form in MainActivity needs these steps without the rest of the account page; a
 * half-set-up secret lives only as long as the page or the form that holds it.
 */
@HiltViewModel
public class SecondFactorViewModel @Inject constructor(
    private val account: AccountRepository,
    private val messages: MessageChannel,
    private val session: Session,
    private val passkeyOrigin: PasskeyOrigin,
) : ViewModel(), SecondFactorActions, StepUpActions {

    private val _secondFactorState = MutableStateFlow(SecondFactorUiState())
    public val secondFactorState: StateFlow<SecondFactorUiState> = _secondFactorState.refreshingOn(flowOf(Unit)) { loadSecondFactor() }
        .stateIn(viewModelScope, WHILE_SHOWN, _secondFactorState.value)

    private val gate = StepUpGate(viewModelScope) {
        // The card knows the status once it has loaded; the server is asked only before that.
        when (_secondFactorState.value.active) {
            true -> StepUpKind.CODE
            false -> StepUpKind.PASSWORD
            null -> account.stepUpKind()
        }
    }

    /** The open step-up dialog; null = none. */
    internal val stepUp: StateFlow<StepUpPrompt?> = gate.prompt

    override fun loadSecondFactor() {
        viewModelScope.launch {
            secondFactorStep({ account.secondFactorStatus() }) { s, d -> s.copy(active = d.active, codesRemaining = d.codesRemaining) }
        }
    }

    /** [password]: the mandatory setup form brings it; settings ask in the step-up dialog. */
    override fun startSecondFactorSetUp(password: String?) {
        val step: suspend (StepUpProof) -> Outcome.Failure? = { proof ->
            secondFactorStep({ account.setUpSecondFactor(proof.password) }) { s, d ->
                s.copy(secret = d.secret, otpauth = otpauthAddress(d.otpauth))
            }
        }
        // The form shows the refusal on its card: it has no step-up dialog.
        if (password != null) {
            viewModelScope.launch {
                step(StepUpProof(password = password))?.let { r -> _secondFactorState.update { it.copy(fetch = loadError(r)) } }
            }
        } else {
            gate.run(asked = true, step)
        }
    }

    override fun confirmSecondFactor(code: String) {
        viewModelScope.launch {
            secondFactorStep({ account.secondFactorConfirm(code.trim()) }, R.string.zf_enabled) { s, d ->
                s.copy(active = true, codesRemaining = d.size, secret = null, otpauth = null, codes = d)
            }
        }
    }

    override fun renewSecondFactorCodes(): Unit = gate.run(asked = true) { proof ->
        secondFactorStep({ account.secondFactorNewCodes(proof) }) { s, d -> s.copy(codesRemaining = d.size, codes = d) }
    }

    override fun disableSecondFactor(): Unit = gate.run(asked = true) { proof ->
        secondFactorStep({ account.disableSecondFactor(proof) }, R.string.zf_disabled) { _, _ ->
            SecondFactorUiState(active = false)
        }
    }

    override fun secondFactorBack(): Unit =
        _secondFactorState.update { it.copy(secret = null, otpauth = null, codes = emptyList(), fetch = Load.Data(Unit)) }

    override fun stepUpConfirm(value: String): Unit = gate.confirm(value)

    override fun stepUpCancel(): Unit = gate.cancel()

    override fun stepUpPasskey(ask: PasskeyAsk): Unit = gate.confirmWithPasskey(account, session, ask, passkeyOrigin)

    /** A step: loading, ask, record the result or the error; a refused proof stays in the step-up dialog. */
    private suspend fun <T> secondFactorStep(
        fetch: suspend () -> Outcome<T>,
        successText: Int? = null,
        after: (SecondFactorUiState, T) -> SecondFactorUiState,
    ): Outcome.Failure? {
        _secondFactorState.update { it.copy(fetch = Load.Loading) }
        return when (val r = fetch()) {
            is Outcome.Success -> {
                successText?.let { messages.show(Message.Resource(it)) }
                _secondFactorState.update { after(it, r.data).copy(fetch = Load.Data(Unit)) }
                null
            }
            is Outcome.Failure -> {
                _secondFactorState.update { it.copy(fetch = if (stepUpRefusal(r)) Load.Data(Unit) else loadError(r)) }
                r
            }
        }
    }
}
