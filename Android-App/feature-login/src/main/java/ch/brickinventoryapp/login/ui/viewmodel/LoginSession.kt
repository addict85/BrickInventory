package ch.brickinventoryapp.login.ui.viewmodel

import ch.brickinventoryapp.dataapi.session.LoginStore
import ch.brickinventoryapp.dataapi.session.RequestBinding
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.session.SessionRepository
import ch.brickinventoryapp.state.ui.Scope
import javax.inject.Inject

/**
 * What every way of signing in shares beyond the page: the stored address, the session and
 * signing out. Password and QR sign-in both end in [loggedIn], so the order of clearing and
 * storing the token cannot drift apart between them.
 */
internal class LoginSession @Inject constructor(
    val session: Session,
    private val scopeService: Scope,
    val store: LoginStore,
    private val sessionService: SessionRepository,
    val addresses: AddressRules,
    private val requestBinding: RequestBinding,
) {
    val isLoggedIn: Boolean get() = session.state.value.isLoggedIn

    /** The token belongs to the old server, so a different one signs out completely first. */
    suspend fun startSetUp(newValue: String) {
        if (isLoggedIn && !addresses.sameServer(store.serverUrlNow(), newValue)) {
            sessionService.logout().join()
        }
        store.saveServerUrl(newValue)
    }

    /**
     * Only now, with the new server's token in hand: the pairing ends, so that
     * signing out reaches the previous server and invalidates its token there.
     */
    suspend fun leavePreviousServer(newValue: String) {
        store.pairingTarget(null)
        sessionService.logout().join()
        store.saveServerUrl(newValue)
    }

    /**
     * Every sign-in starts with "all accounts" — BEFORE the token: it triggers the
     * loading of accounts and filters, and that should see the cleared state.
     */
    suspend fun loggedIn(token: String, user: String, admin: Boolean): Unit = sessionService.signIn {
        scopeService.loginBegins()
        store.saveAuthToken(token)
        // Right after the token: the server takes the request key only in the first minutes of the access.
        requestBinding.afterSignIn()
        store.saveUsername(user)
        session.loggedIn(admin)
    }
}
