package ch.brickinventoryapp.login.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.account.ManagementRepository
import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.login.ui.LoginForm
import ch.brickinventoryapp.login.ui.LoginUiState
import ch.brickinventoryapp.login.ui.SetupCheck
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.PageState
import ch.brickinventoryapp.state.ui.errorMessage
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.servers
import ch.brickinventoryapp.uistate.withoutError
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Set up a server, sign in (password, second factor, passkey, QR), create an account, forgot password. Bound
 * to the Activity, because the QR path leaves setup while sign-in is still running. Password sign-in, QR
 * pairing with its pin rules and the account forms are collaborators on one page state.
 */
@HiltViewModel
internal class LoginViewModel @Inject constructor(
    private val steps: LoginSession,
    internal val pins: QrPinRules,
    account: AccountRepository,
    private val saved: SavedStateHandle,
    /** Only for the public start status: whether a typed address is a BrickInventory server at all. */
    private val probe: ManagementRepository,
    passkeyOrigin: PasskeyOrigin,
) : ViewModel() {

    val state: StateFlow<AppUiState> = steps.session.state

    private val _loginState = MutableStateFlow(
        LoginUiState(
            form = LoginForm.entries.firstOrNull { it.name == saved[FORM] } ?: LoginForm.LOGIN,
            fullAccess = saved[FULL_ACCESS] ?: false
        )
    )
    internal val loginState: StateFlow<LoginUiState> = _loginState.asStateFlow()

    private val page = LoginPage(PageState(_loginState), viewModelScope, steps, account)
    internal val password = PasswordSignIn(page, passkeyOrigin)
    internal val qr = QrSignIn(page, pins)
    internal val forms = AccountForms(page)

    /** Is registration open on this server? Asked while the sign-in screen is shown, anew per address. */
    @OptIn(ExperimentalCoroutinesApi::class)
    internal val registrationOpen: StateFlow<Boolean?> =
        steps.session.servers().mapLatest { forms.registrationOpen() }.stateIn(viewModelScope, WHILE_SHOWN, null)

    init {
        // The open form and the admin checkbox survive a process death; the typed text lives
        // in the screen (rememberSaveable), password and code deliberately nowhere.
        viewModelScope.launch {
            _loginState.collect {
                saved[FORM] = it.form.name
                saved[FULL_ACCESS] = it.fullAccess
            }
        }
    }

    /**
     * Only an https address is saved; false means rejected, setup
     * stays put. A different server signs out completely beforehand
     * (via the SessionService, the app's usual path), because the token belongs to the old one.
     * Directly only as „Trotzdem speichern“; „Weiter“ asks the address first ([checkServerUrl]).
     */
    fun saveServerUrl(url: String): Boolean {
        val addresses = steps.addresses
        val newValue = addresses.normalize(url)
        if (addresses.addressError(newValue, addresses.development) != null) return false
        viewModelScope.launch {
            steps.startSetUp(newValue)
            _loginState.update { it.copy(setup = SetupCheck.Saved) }
        }
        return true
    }

    /**
     * „Weiter“ in setup: asks the address before saving it. As the pairing target, so the request takes
     * the same trust path as every other (certificate question included) and no token goes there.
     */
    fun checkServerUrl(url: String) {
        val addresses = steps.addresses
        val newValue = addresses.normalize(url)
        if (addresses.addressError(newValue, addresses.development) != null || _loginState.value.setup == SetupCheck.Running) return
        _loginState.update { it.copy(setup = SetupCheck.Running) }
        val cancelled = check
        check = viewModelScope.launch {
            // A cancelled check still takes its address back; only then may this one set its own.
            cancelled?.join()
            val found = try {
                steps.store.pairingTarget(newValue)
                pins.afterCertificateQuestion(newValue, onDeclined = { _loginState.update { it.copy(setup = SetupCheck.Idle) } }) {
                    probe.getStartupStatus()
                }
            } finally {
                steps.store.pairingTarget(null)
            }
            when {
                _loginState.value.setup != SetupCheck.Running -> Unit
                found is Outcome.Failure -> _loginState.update { it.copy(setup = found.asSetupCheck()) }
                else -> saveServerUrl(newValue)
            }
        }
    }

    private var check: Job? = null

    /** The user does not want to wait for the time limit of an unreachable address. */
    fun cancelCheck() {
        check?.cancel()
        setupSeen()
    }

    /** The route moved on after [SetupCheck.Saved], or the user edits the address again. */
    fun setupSeen() = _loginState.update { it.copy(setup = SetupCheck.Idle) }

    /** The „mit Verwalterrechten“ checkbox in the sign-in form. */
    fun setFullAccess(on: Boolean) = _loginState.update { it.copy(fullAccess = on) }

    fun showLoginForm(form: LoginForm) {
        // The message and error go along, otherwise the registration's confirmation
        // would still be showing in the "forgot password" form.
        _loginState.update { it.copy(form = form, message = null, hint = null, account = it.account.withoutError()) }
    }
}

private const val FORM = "login.form"
private const val FULL_ACCESS = "login.fullAccess"

/**
 * A 404 without the server's own code, or an answer that is no JSON of ours: whatever runs there, it
 * is not the BrickInventory Manager. Said as such, not as a server problem with an error code.
 */
internal val Outcome.Failure.notBrickInventory: Boolean
    get() = (this is Outcome.Failure.Server && status == HTTP_NOT_FOUND && code == null) || this is Outcome.Failure.Unknown

private const val HTTP_NOT_FOUND = 404

private fun Outcome.Failure.asSetupCheck(): SetupCheck = when {
    transient -> SetupCheck.NotFound
    notBrickInventory || this is Outcome.Failure.EmptyResponse -> SetupCheck.NotBrickInventory
    else -> SetupCheck.Failed(errorMessage(this))
}
