package ch.brickinventoryapp.login.ui.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.login.ui.LoginForm
import ch.brickinventoryapp.login.ui.LoginUiState
import ch.brickinventoryapp.session.AppUiState
import ch.brickinventoryapp.state.ui.viewmodel.Messages
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import ch.brickinventoryapp.state.ui.viewmodel.logoutSequence
import ch.brickinventoryapp.state.ui.viewmodel.servers
import ch.brickinventoryapp.uistate.withoutError
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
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
    messages: Messages,
    private val saved: SavedStateHandle,
) : ViewModel() {

    val state: StateFlow<AppUiState> = steps.session.state

    init {
        logoutSequence(steps.session) { reset() }
    }

    private val _loginState = MutableStateFlow(LoginUiState(
        form = LoginForm.entries.firstOrNull { it.name == saved[FORM] } ?: LoginForm.LOGIN,
        fullAccess = saved[FULL_ACCESS] ?: false))
    internal val loginState: StateFlow<LoginUiState> = _loginState.asStateFlow()

    private val page = LoginPage(_loginState, viewModelScope, steps, account)
    internal val password = PasswordSignIn(page)
    internal val qr = QrSignIn(page, pins)
    internal val forms = AccountForms(page, messages)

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
     */
    fun saveServerUrl(url: String): Boolean {
        val addresses = steps.addresses
        val newValue = addresses.normalize(url)
        if (addresses.addressError(newValue, addresses.development) != null) return false
        viewModelScope.launch { steps.setUpOne(newValue) }
        return true
    }

    /** The „mit Verwalterrechten“ checkbox in the sign-in form. */
    fun setFullAccess(on: Boolean) = _loginState.update { it.copy(fullAccess = on) }

    fun showLoginForm(form: LoginForm) {
        // The message and error go along, otherwise the registration's confirmation
        // would still be showing in the "forgot password" form.
        _loginState.update { it.copy(form = form, message = null, hint = null, account = it.account.withoutError()) }
    }

    private fun reset() {
        _loginState.value = LoginUiState()
    }
}

private const val FORM = "login.form"
private const val FULL_ACCESS = "login.fullAccess"
