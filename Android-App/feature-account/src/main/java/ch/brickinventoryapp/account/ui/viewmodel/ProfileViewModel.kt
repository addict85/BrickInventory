package ch.brickinventoryapp.account.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.account.ui.AccountUiState
import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.session.GuestShares
import ch.brickinventoryapp.dataapi.session.UnsentEdits
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.domain.ProfileChange
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.session.SessionRepository
import ch.brickinventoryapp.state.ui.StepUpGate
import ch.brickinventoryapp.state.ui.confirmWithPasskey
import ch.brickinventoryapp.state.ui.failed
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.stepUpKind
import ch.brickinventoryapp.state.ui.stepUpRefusal
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.PasskeyAsk
import ch.brickinventoryapp.uistate.StepUpPrompt
import ch.brickinventoryapp.uistate.ended
import ch.brickinventoryapp.uistate.withoutError
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * The account card: profile, password and deleting the account. Tied to the account page's destination,
 * so the profile lives only while the page is open; MainActivity holds a second one for the start-password
 * form, which reads [accountState] and loads nothing.
 */
@HiltViewModel
public class ProfileViewModel @Inject constructor(
    private val account: AccountRepository,
    private val messages: MessageChannel,
    private val session: Session,
    private val sessionService: SessionRepository,
    private val passkeyOrigin: PasskeyOrigin,
) : ViewModel(), ProfileActions, StepUpActions {

    private val _accountState = MutableStateFlow(AccountUiState())
    public val accountState: StateFlow<AccountUiState> = _accountState.asStateFlow()

    /** The account state as the account page reads it: only whoever opens it loads the profile. */
    internal val accountPage: StateFlow<AccountUiState> = accountState.refreshingOn(flowOf(Unit)) { loadProfile() }
        .stateIn(viewModelScope, WHILE_SHOWN, accountState.value)

    private val gate = StepUpGate(viewModelScope) { account.stepUpKind() }

    /** The open step-up dialog; null = none. */
    internal val stepUp: StateFlow<StepUpPrompt?> = gate.prompt

    internal fun loadProfile() {
        viewModelScope.launch {
            _accountState.update { it.copy(fetch = Load.Loading, save = it.save.withoutError()) }
            fetchProfile()
        }
    }

    /** Leaves an error standing that the save set beforehand (mail not sent). */
    private suspend fun fetchProfile() {
        when (val r = account.getProfile()) {
            is Outcome.Success -> _accountState.update { it.copy(fetch = Load.Data(Unit), profile = r.data) }
            is Outcome.Failure -> _accountState.update { it.copy(fetch = loadError(r)) }
        }
    }

    /** A new address takes over "forgot password": only then the step-up proof comes first. */
    override fun saveProfile(username: String, email: String, firstName: String, lastName: String) {
        val change = ProfileChange(
            user = username.trim(),
            email = email.trim(),
            // Empty means "not given", not "empty first name".
            firstName = firstName.trim().ifBlank { null },
            lastName = lastName.trim().ifBlank { null },
        )
        val profile = _accountState.value.profile
        val newAddress = !change.email.equals(profile?.email.orEmpty(), ignoreCase = true) &&
            !change.email.equals(profile?.emailNew.orEmpty(), ignoreCase = true)
        gate.run(asked = newAddress) { proof ->
            _accountState.update { it.copy(save = Operation.Running, message = null) }
            when (val r = account.updateProfile(change, proof)) {
                is Outcome.Success -> {
                    // A new address only takes effect after the link: "saved" alone would
                    // suggest it already applies, and without the mail it waits for nothing.
                    val withoutMail = r.data.newAddress && !r.data.mailSent
                    _accountState.update {
                        it.copy(
                            message = when {
                                withoutMail -> null
                                r.data.newAddress -> Message.Resource(R.string.account_email_link_sent, listOf(change.email))
                                else -> Message.Resource(R.string.account_saved)
                            },
                            save = ended(if (withoutMail) Message.Resource(R.string.account_email_not_sent) else null)
                        )
                    }
                    // Fetch again: the server normalizes, the card shows its state.
                    fetchProfile()
                    null
                }
                is Outcome.Failure -> {
                    _accountState.update { it.copy(save = if (stepUpRefusal(r)) Operation.Done else failed(r)) }
                    r
                }
            }
        }
    }

    /**
     * Change password. The server then invalidates ALL of the account's tokens, this one included; that's why it goes
     * through the app's full sign-out path afterward. The explanation goes into the snackbar — the account card is gone
     * by then. The start-password form brings its own proof ([current], [code]); settings ask in the step-up dialog.
     */
    public fun changePassword(current: String, newValue: String, code: String? = null) {
        viewModelScope.launch { changePasswordWith(newValue, StepUpProof(current, code?.trim()?.ifBlank { null })) }
    }

    override fun changePasswordStepped(newValue: String, revokePasskeys: Boolean): Unit =
        gate.run(asked = true) { proof -> changePasswordWith(newValue, proof, revokePasskeys) }

    private suspend fun changePasswordWith(newValue: String, proof: StepUpProof, revokePasskeys: Boolean = false): Outcome.Failure? {
        _accountState.update { it.copy(save = Operation.Running, message = null) }
        return when (val r = account.changePassword(proof.password.orEmpty(), newValue, proof.code, proof.passkey, revokePasskeys)) {
            is Outcome.Success -> {
                sessionService.logout()
                messages.show(Message.Resource(R.string.account_password_changed))
                _accountState.value = AccountUiState()
                null
            }
            is Outcome.Failure -> {
                // In the dialog the refusal stays there. The start-password form shows it and, with an
                // active factor, the code field, which the next request carries along.
                val needsCode = r.code == ErrorCode.SECOND_FACTOR_NEEDED || r.code == ErrorCode.SECOND_FACTOR_WRONG
                _accountState.update {
                    if (gate.open && stepUpRefusal(r)) {
                        it.copy(save = Operation.Done)
                    } else {
                        it.copy(save = failed(r), codeNeeded = it.codeNeeded || needsCode)
                    }
                }
                r
            }
        }
    }

    /**
     * The own account, for good: always with a fresh proof first. Afterwards this device is signed
     * out like after a password change; the server has already ended every access.
     */
    override fun deleteAccount(): Unit = gate.run(asked = true) { proof ->
        when (val r = account.deleteAccount(proof)) {
            is Outcome.Success -> {
                // The account is gone for good: nothing of this person stays, received shares included.
                sessionService.logout(GuestShares.REMOVE, UnsentEdits.DROP)
                messages.show(Message.Resource(R.string.account_deleted))
                _accountState.value = AccountUiState()
                null
            }
            is Outcome.Failure -> {
                if (!stepUpRefusal(r)) _accountState.update { it.copy(save = failed(r)) }
                r
            }
        }
    }

    /** Clear the account card's message/error once the user types on. */
    override fun accountMessageRoute(): Unit = _accountState.update { it.copy(message = null, save = it.save.withoutError()) }

    override fun stepUpConfirm(value: String): Unit = gate.confirm(value)

    override fun stepUpCancel(): Unit = gate.cancel()

    override fun stepUpPasskey(ask: PasskeyAsk): Unit = gate.confirmWithPasskey(account, session, ask, passkeyOrigin)
}
