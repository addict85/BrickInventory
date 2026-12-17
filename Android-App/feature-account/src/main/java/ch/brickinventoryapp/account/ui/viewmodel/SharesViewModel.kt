package ch.brickinventoryapp.account.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.account.ui.InviteForm
import ch.brickinventoryapp.account.ui.ShareAction
import ch.brickinventoryapp.account.ui.SharesUiState
import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.share.OwnShare
import ch.brickinventoryapp.dataapi.share.OwnSharesRepository
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.model.util.fmtDatum
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.ui.PageState
import ch.brickinventoryapp.state.ui.StepUpGate
import ch.brickinventoryapp.state.ui.confirmWithPasskey
import ch.brickinventoryapp.state.ui.errorMessage
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.stepUpKind
import ch.brickinventoryapp.state.ui.stepUpRefusal
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.PasskeyAsk
import ch.brickinventoryapp.uistate.StepUpPrompt
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.Locale
import javax.inject.Inject

/** What the shares page can do; the screen takes this, not the ViewModel, so it shows without Hilt. */
internal interface SharesActions {
    fun load()

    fun edit(form: InviteForm)

    /** [language] of the invitation mail: the app's, `de` or `en`. */
    fun invite(language: String)

    fun extend(id: Int)

    /** Only after the screen's confirmation: every guest device loses access at once. */
    fun revoke(id: Int)

    fun resend(id: Int)
}

/**
 * The owner's shares, as on the web page „Konto → Freigaben“. Online only and without the outbox: a revocation
 * that waited for the network would leave the guest looking meanwhile, an invitation would mail its code late.
 */
@HiltViewModel
internal class SharesViewModel @Inject constructor(
    private val repo: OwnSharesRepository,
    private val messages: MessageChannel,
    private val account: AccountRepository,
    private val session: Session,
    private val passkeyOrigin: PasskeyOrigin,
) : ViewModel(), SharesActions, StepUpActions {

    private val _state = MutableStateFlow(SharesUiState())

    /** Fresh on every visit: a guest may have opened the share in the meantime. */
    internal val state: StateFlow<SharesUiState> = _state.refreshingOn(flowOf(Unit)) { load() }
        .stateIn(viewModelScope, WHILE_SHOWN, _state.value)

    /** Inviting and extending open lasting access: the server asks for a fresh proof, the dialog answers it. */
    private val gate = StepUpGate(viewModelScope, passkeyWithPassword = false) { account.stepUpKind() }

    /** The open step-up dialog; null = none. */
    internal val stepUp: StateFlow<StepUpPrompt?> = gate.prompt

    private val inviting = ShareInviting(repo, messages, PageState(_state), gate, ::load)

    override fun load() {
        viewModelScope.launch {
            _state.update { it.copy(fetch = Load.Loads) }
            when (val r = repo.list()) {
                is Outcome.Success -> _state.update {
                    it.copy(
                        fetch = Load.Data(Unit),
                        loaded = true,
                        mailReady = r.data.mailReady,
                        languages = r.data.languages,
                        shares = r.data.shares,
                    )
                }
                is Outcome.Failure -> _state.update { it.copy(fetch = loadError(r)) }
            }
        }
    }

    override fun edit(form: InviteForm): Unit = inviting.edit(form)

    override fun invite(language: String): Unit = inviting.send(language)

    /** 90 days from today, as the web's button says. */
    override fun extend(id: Int) {
        if (_state.value.working != null || gate.open) return
        _state.update { it.copy(working = id to ShareAction.EXTEND) }
        gate.run(asked = false) { proof -> extendWith(id, proof) }
    }

    private suspend fun extendWith(id: Int, proof: StepUpProof): Outcome.Failure? {
        val r = repo.extend(id, EXTEND_DAYS, proof)
        if (r is Outcome.Failure && stepUpRefusal(r)) return r
        when (r) {
            is Outcome.Success -> {
                messages.show(Message.Resource(R.string.shares_extended, listOf(fmtDatum(r.data.expiresAt, Locale.getDefault()).orEmpty())))
                load()
            }
            is Outcome.Failure -> messages.show(errorMessage(r))
        }
        _state.update { it.copy(working = null) }
        return null
    }

    override fun revoke(id: Int) = act(id, ShareAction.REVOKE, { repo.revoke(id) }) { Message.Resource(R.string.shares_revoked) }

    /** The sentence says that the old link stops working: whoever still holds it will not get in. */
    override fun resend(id: Int) = act(id, ShareAction.RESEND, { repo.resend(id) }) { share ->
        Message.Resource(R.string.shares_resent, listOf(share.email))
    }

    private fun act(id: Int, action: ShareAction, call: suspend () -> Outcome<OwnShare>, done: (OwnShare) -> Message) {
        if (_state.value.working != null) return
        _state.update { it.copy(working = id to action) }
        viewModelScope.launch {
            when (val r = call()) {
                is Outcome.Success -> {
                    messages.show(done(r.data))
                    // Reloads instead of patching the row: the list shows what the server now holds.
                    load()
                }
                is Outcome.Failure -> messages.show(errorMessage(r))
            }
            _state.update { it.copy(working = null) }
        }
    }

    override fun stepUpConfirm(value: String): Unit = gate.confirm(value)

    override fun stepUpCancel() {
        gate.cancel()
        inviting.cancelled()
        _state.update { it.copy(working = null) }
    }

    override fun stepUpPasskey(ask: PasskeyAsk): Unit = gate.confirmWithPasskey(account, session, ask, passkeyOrigin)

    private companion object {
        const val EXTEND_DAYS = 90
    }
}
