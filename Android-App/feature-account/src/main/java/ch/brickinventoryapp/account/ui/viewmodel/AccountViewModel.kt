package ch.brickinventoryapp.account.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.account.ui.AccountUiState
import ch.brickinventoryapp.account.ui.DesignChoice
import ch.brickinventoryapp.account.ui.DevicesPrompt
import ch.brickinventoryapp.account.ui.DevicesUiState
import ch.brickinventoryapp.account.ui.PasskeysUiState
import ch.brickinventoryapp.account.ui.SecondFactorUiState
import ch.brickinventoryapp.account.ui.StepUpKind
import ch.brickinventoryapp.account.ui.StepUpPrompt
import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.DesignState
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.domain.ProfileChange
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.model.util.otpauthAddress
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.session.Session
import ch.brickinventoryapp.session.SessionRepository
import ch.brickinventoryapp.state.ui.PasskeyAsk
import ch.brickinventoryapp.state.ui.errorMessage
import ch.brickinventoryapp.state.ui.failed
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.state.ui.passkeyStepUp
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.ended
import ch.brickinventoryapp.uistate.running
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
 * One's own account: profile, password, signed-in devices, second factor.
 *
 * Tied to the account page's destination, not to the Activity: profile, device list and a half-set-up TOTP
 * secret only live as long as the page is open, and no sign-out needs to clean them up separately.
 */
@HiltViewModel
public class AccountViewModel @Inject constructor(
    private val account: AccountRepository,
    private val messages: MessageChannel,
    private val session: Session,
    private val sessionService: SessionRepository,
    private val passkeyOrigin: PasskeyOrigin,
) : ViewModel(), DevicesActions, SecondFactorActions, StepUpActions, PasskeysActions {

    private val _accountState = MutableStateFlow(AccountUiState())
    public val accountState: StateFlow<AccountUiState> = _accountState.asStateFlow()
    private val _devicesState = MutableStateFlow(DevicesUiState())
    internal val devicesState: StateFlow<DevicesUiState> = _devicesState.refreshingOn(flowOf(Unit)) { loadDevices() }
        .stateIn(viewModelScope, WHILE_SHOWN, _devicesState.value)
    /** Device list and second factor as they are, without loading on showing: for the tests. */
    internal val devices: StateFlow<DevicesUiState> = _devicesState.asStateFlow()
    private val _secondFactorState = MutableStateFlow(SecondFactorUiState())
    internal val secondFactor: StateFlow<SecondFactorUiState> = _secondFactorState.asStateFlow()
    public val secondFactorState: StateFlow<SecondFactorUiState> = _secondFactorState.refreshingOn(flowOf(Unit)) { loadSecondFactor() }
        .stateIn(viewModelScope, WHILE_SHOWN, _secondFactorState.value)

    private val _passkeysState = MutableStateFlow(PasskeysUiState())
    internal val passkeysState: StateFlow<PasskeysUiState> = _passkeysState.refreshingOn(flowOf(Unit)) { loadPasskeys() }
        .stateIn(viewModelScope, WHILE_SHOWN, _passkeysState.value)
    /** The passkeys as they are, without loading on showing: for the tests. */
    internal val passkeys: StateFlow<PasskeysUiState> = _passkeysState.asStateFlow()

    /**
     * The account state, as the account page reads it: only whoever opens it loads the profile.
     * The start-password mask reads [accountState] and loads nothing.
     */
    public val accountPage: StateFlow<AccountUiState> = accountState.refreshingOn(flowOf(Unit)) { loadProfile() }
        .stateIn(viewModelScope, WHILE_SHOWN, accountState.value)

    private val gate = StepUpGate(viewModelScope) {
        // Unknown status: the password; if the server wants the code instead, the dialog switches.
        val active = _secondFactorState.value.active ?: when (val r = account.secondFactorStatus()) {
            is Outcome.Success -> r.data.active
            is Outcome.Failure -> false
        }
        if (active) StepUpKind.CODE else StepUpKind.PASSWORD
    }
    /** The open step-up dialog; null = none. */
    internal val stepUp: StateFlow<StepUpPrompt?> = gate.prompt

    /** Only the design, for the settings page: profile and devices stay with the account page. */
    public val designPage: StateFlow<AccountUiState> = accountState.refreshingOn(flowOf(Unit)) { loadDesign() }
        .stateIn(viewModelScope, WHILE_SHOWN, accountState.value)

    // ── Profile and password ──────────────────────────────────────────────────

    public fun loadProfile() {
        viewModelScope.launch {
            _accountState.update { it.copy(fetch = Load.Loads, save = it.save.withoutError()) }
            fetchProfile()
        }
    }

    /** Leaves an error standing that the save set beforehand (mail not sent). */
    private suspend fun fetchProfile() {
        when (val r = account.getProfile()) {
            is Outcome.Success -> _accountState.update {
                it.copy(fetch = Load.Data(Unit), profile = r.data)
            }
            is Outcome.Failure -> _accountState.update { it.copy(fetch = loadError(r)) }
        }
    }

    /** A new address takes over "forgot password": only then the step-up proof comes first. */
    public fun saveProfile(username: String, email: String, firstName: String, lastName: String) {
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
                    _accountState.update { it.copy(
                        message = when {
                            withoutMail -> null
                            r.data.newAddress -> Message.Resource(R.string.account_email_link_sent, listOf(change.email))
                            else -> Message.Resource(R.string.account_saved)
                        },
                        save = ended(if (withoutMail) Message.Resource(R.string.account_email_not_sent) else null)) }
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
     * by then. The start-password mask brings its own proof ([current], [code]); settings ask in the step-up dialog.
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
                // In the dialog the refusal stays there. The start-password mask shows it and, with an
                // active factor, the code field, which the next request carries along.
                val needsCode = r.code == ErrorCode.SECOND_FACTOR_NEEDED || r.code == ErrorCode.SECOND_FACTOR_WRONG
                _accountState.update {
                    if (gate.open && stepUpRefusal(r)) it.copy(save = Operation.Done)
                    else it.copy(save = failed(r), codeNeeded = it.codeNeeded || needsCode)
                }
                r
            }
        }
    }

    override fun stepUpConfirm(value: String): Unit = gate.confirm(value)

    override fun stepUpCancel(): Unit = gate.cancel()

    override fun stepUpPasskey(ask: PasskeyAsk): Unit =
        gate.confirmWithPasskey { passkeyStepUp(account::passkeyOptions, session.state.value.serverUrl, ask, passkeyOrigin) }

    /**
     * The own account, for good: always with a fresh proof first. Afterwards this device is signed
     * out like after a password change; the server has already ended every access.
     */
    override fun deleteAccount(): Unit = gate.run(asked = true) { proof ->
        when (val r = account.deleteAccount(proof)) {
            is Outcome.Success -> {
                sessionService.logout()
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

    // ── Account design ────────────────────────────────────────────────────

    /** With a token, /settings/theme delivers THIS account's design plus the default. */
    public fun loadDesign() {
        viewModelScope.launch {
            val r = account.getAppTheme()
            if (r is Outcome.Success) _accountState.update { it.copy(design = designChoice(r.data)) }
        }
    }

    /**
     * Choose your own design; null means the admin's default. The response names
     * the effective design, and it applies right away across the whole app.
     */
    public fun chooseDesign(own: Design?) {
        viewModelScope.launch {
            when (val r = account.setOwnDesign(own)) {
                is Outcome.Success -> {
                    r.data.effective?.let(session::setDesign)
                    _accountState.update { it.copy(design = designChoice(r.data), save = it.save.withoutError()) }
                }
                is Outcome.Failure -> _accountState.update { it.copy(save = failed(r)) }
            }
        }
    }

    /** Without `default` the server is older and knows no per-account design: then no choice. */
    private fun designChoice(a: DesignState) =
        a.default?.let { DesignChoice(a.effective ?: it, it, a.own) }

    /** Clear the account card's message/error once the user types on. */
    public fun accountMessageRoute(): Unit = _accountState.update { it.copy(message = null, save = it.save.withoutError()) }

    // ── Signed-in devices ───────────────────────────────────────────────────

    override fun loadDevices() {
        viewModelScope.launch {
            _devicesState.update { it.copy(fetch = Load.Loads) }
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
            if (list.none { !it.current }) { messages.show(Message.Resource(R.string.tokens_no_others)); return }
        }
        _devicesState.update { it.copy(prompt = DevicesPrompt(tokenId), fetch = Load.Data(Unit)) }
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
                        val gone = r.data
                        messages.show(Message.Quantity(R.plurals.tokens_revoked_n, gone))
                        null
                    }
                    is Outcome.Failure -> r
                }
            }
            _devicesState.update { it.copy(prompt = null) }
            if (error == null) loadDevices() else messages.show(errorMessage(error))
        }
    }

    // ── Passkeys ─────────────────────────────────────────────────────────────

    override fun loadPasskeys() {
        viewModelScope.launch {
            _passkeysState.update { it.copy(fetch = Load.Loads) }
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

    // ── Zweiter Faktor ───────────────────────────────────────────────────────

    override fun loadSecondFactor() {
        viewModelScope.launch {
            secondFactorStep({ account.secondFactorStatus() }) { s, d -> s.copy(active = d.active, codesRemaining = d.codesRemaining) }
        }
    }

    /** [password]: the mandatory setup mask brings it; settings ask in the step-up dialog. */
    override fun setUpSecondFactorOne(password: String?) {
        val step: suspend (StepUpProof) -> Outcome.Failure? = { proof ->
            secondFactorStep({ account.setUpSecondFactor(proof.password) }) { s, d ->
                s.copy(secret = d.secret, otpauth = otpauthAddress(d.otpauth))
            }
        }
        // The mask shows the refusal on its card: it has no step-up dialog.
        if (password != null) viewModelScope.launch {
            step(StepUpProof(password = password))?.let { r -> _secondFactorState.update { it.copy(fetch = loadError(r)) } }
        }
        else gate.run(asked = true, step)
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

    /** A step: loading, ask, record the result or the error; a refused proof stays in the step-up dialog. */
    private suspend fun <T> secondFactorStep(
        fetch: suspend () -> Outcome<T>,
        successText: Int? = null,
        after: (SecondFactorUiState, T) -> SecondFactorUiState,
    ): Outcome.Failure? {
        _secondFactorState.update { it.copy(fetch = Load.Loads) }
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
