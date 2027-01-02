package ch.brickinventoryapp.login.ui

import android.os.Build
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.compose.composable
import androidx.navigation.compose.navigation
import ch.brickinventoryapp.auth.StepGuard
import ch.brickinventoryapp.login.ui.screens.LoginActions
import ch.brickinventoryapp.login.ui.screens.LoginScreen
import ch.brickinventoryapp.login.ui.screens.LoginScreenState
import ch.brickinventoryapp.login.ui.screens.QrAccountQuestion
import ch.brickinventoryapp.login.ui.screens.ServerStartDisplay
import ch.brickinventoryapp.login.ui.screens.SetupScreen
import ch.brickinventoryapp.login.ui.viewmodel.LoginViewModel
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.domain.StartStateView
import ch.brickinventoryapp.state.ui.viewmodel.AppearanceActions
import ch.brickinventoryapp.uishell.auth.AppLocks

/** What sign-in needs from the app: only the app knows where it goes after signing in. */
public interface LoginNavigation {
    public val navController: NavHostController

    /** The app language lives with the activity; setup offers it before any sign-in. */
    public val appearance: AppearanceActions

    /** Sign-in succeeded; the sign-in destinations leave the stack. */
    public fun loggedIn()

    /** The activity's device lock: a token with full access is asked for only behind it. */
    public val stepGuard: StepGuard

    /** The activity's app locks: setup offers them, because hardly anyone searches the settings afterwards. */
    public val locks: AppLocks

    /** Which server address setup accepts (core-network's rules). */
    public val addressRules: AddressRules

    /** Opens „Shared with me“ from setup, once the device holds a received share; null hides the entry. */
    @Composable
    public fun sharesEntry(): (() -> Unit)? = null
}

/**
 * Setup and sign-in as their own subgraph ([LoginTarget.Area]): a QR sign-in begins in setup and continues
 * after switching to sign-in. The ViewModel is therefore tied to the subgraph's entry and ends with it.
 * [begin] is setup or sign-in.
 */
public fun NavGraphBuilder.loginGraph(navigation: LoginNavigation, begin: LoginTarget) {
    navigation<LoginTarget.Area>(startDestination = begin) {
        setupTarget(navigation)
        loginTarget(navigation)
    }
}

/** The subgraph's ViewModel, bound to its entry. */
@Composable
private fun loginViewModel(navController: NavHostController, entry: NavBackStackEntry): LoginViewModel {
    val area = remember(entry) { navController.getBackStackEntry<LoginTarget.Area>() }
    return hiltViewModel(area)
}

/** Enter the server address or take it over via QR code. */
private fun NavGraphBuilder.setupTarget(navigation: LoginNavigation) {
    val navController = navigation.navController
    composable<LoginTarget.Setup> { entry ->
        val loginVm = loginViewModel(navController, entry)
        val state by loginVm.state.collectAsStateWithLifecycle()
        val login by loginVm.loginState.collectAsStateWithLifecycle()
        // Saved only once the address answered (or the user chose so): a different server signs
        // out via the app's full path before the new address takes effect (LoginViewModel.saveServerUrl).
        LaunchedEffect(login.setup) {
            if (login.setup == SetupCheck.Saved) {
                loginVm.setupSeen()
                navController.navigate(LoginTarget.Login) { popUpTo<LoginTarget.Setup> { inclusive = true } }
            }
        }
        SetupScreen(
            currentUrl = state.serverUrl,
            addresses = navigation.addressRules,
            onSave = { url -> loginVm.checkServerUrl(url) },
            onCancelCheck = loginVm::cancelCheck,
            check = login.setup,
            onSaveAnyway = { url -> loginVm.saveServerUrl(url) },
            onEdit = loginVm::setupSeen,
            // Only after the confirmation in the setup screen; sign-in
            // jumps to the gallery on success.
            onQrScanned = { qr, pinInput ->
                // The device name appears in the browser at the question „Gerät koppeln?“.
                loginVm.qr.loginWithQrToken(
                    qr.url,
                    qr.token,
                    fingerprint = qr.fingerprint,
                    leaf = qr.leaf,
                    pinSwitchInput = pinInput,
                    device = Build.MODEL.orEmpty().ifBlank { "Android App" }
                )
                navController.navigate(LoginTarget.Login) {
                    popUpTo<LoginTarget.Setup> { inclusive = true }
                }
            },
            previousPin = loginVm.pins::previousPin,
            mustTypeIn = loginVm.pins::mustTypeIn,
            newTrust = loginVm.pins::newTrust,
            language = state.language,
            onLanguage = navigation.appearance::setLanguage,
            onOpenShares = navigation.sharesEntry(),
            locks = navigation.locks,
        )
    }
}

/** Sign in, register and passkey; while the server is starting, its progress. */
private fun NavGraphBuilder.loginTarget(navigation: LoginNavigation) {
    val navController = navigation.navController
    composable<LoginTarget.Login> { entry ->
        val loginVm = loginViewModel(navController, entry)
        val state by loginVm.state.collectAsStateWithLifecycle()
        val loginUiState by loginVm.loginState.collectAsStateWithLifecycle()
        val activity = LocalContext.current
        val passkeys = remember(activity) { CredentialManagerQuery(activity) }
        val registrationOpen by loginVm.registrationOpen.collectAsStateWithLifecycle()
        LoginOrServerStart(state.startupStatus, state.isLoggedIn, navigation::loggedIn) {
            LoginScreen(
                state = LoginScreenState(
                    serverUrl = state.serverUrl,
                    login = loginUiState.login,
                    refused = loginUiState.refused,
                    qrConfirmation = loginUiState.qrConfirmation,
                    codeNeeded = loginUiState.codeNeeded,
                    form = loginUiState.form,
                    registrationOpen = registrationOpen,
                    account = loginUiState.account,
                    message = loginUiState.message,
                    hint = loginUiState.hint,
                    fullAccess = loginUiState.fullAccess,
                    passkeyInsteadOfCode = loginUiState.passkeyInsteadOfCode,
                ),
                actions = remember(loginVm, passkeys) { GraphLoginActions(loginVm, passkeys, navController) },
                guard = navigation.stepGuard,
            )
        }
        loginUiState.qrAccount?.let { QrAccountQuestion(it, loginVm.qr::decideQrAccount) }
    }
}

/**
 * While the server is starting ([serverStart] only has a value when it answers and denies `ready`),
 * its progress stands in place of the form: a network message would sound like an error. The jump
 * after signing in follows either way — the switch to „started“ can come at any time.
 */
@Composable
internal fun LoginOrServerStart(serverStart: StartStateView?, loggedIn: Boolean, onLoggedIn: () -> Unit, form: @Composable () -> Unit) {
    if (serverStart != null) ServerStartDisplay(serverStart) else form()
    LaunchedEffect(loggedIn) { if (loggedIn) onLoggedIn() }
}

/** The sign-in screen's actions on the ViewModel; the passkey query is tied to the Activity (system picker). */
private class GraphLoginActions(
    private val loginVm: LoginViewModel,
    private val passkeys: CredentialManagerQuery,
    private val navController: NavHostController,
) : LoginActions {
    override fun login(username: String, password: String, code: String?) = loginVm.password.login(username, password, code)
    override fun showForm(form: LoginForm) = loginVm.showLoginForm(form)
    override fun register(username: String, email: String, firstName: String, lastName: String, password: String) =
        loginVm.forms.register(username, email, firstName, lastName, password)
    override fun forgotPassword(email: String) = loginVm.forms.forgotPassword(email)
    override fun setFullAccess(on: Boolean) = loginVm.setFullAccess(on)
    override fun forgetCode() = loginVm.password.forgetCode()
    override val offersPasskey get() = true
    override fun loginPasskey() = loginVm.password.loginPasskey(passkeys)
    override fun passkeyInsteadOfCode(username: String, password: String) =
        loginVm.password.passkeyInsteadOfCode(username, password, passkeys)
    override fun changeServer() {
        navController.navigate(LoginTarget.Setup) {
            popUpTo<LoginTarget.Login> { inclusive = true }
        }
    }
}
