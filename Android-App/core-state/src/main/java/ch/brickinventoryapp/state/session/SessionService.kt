package ch.brickinventoryapp.state.session

import ch.brickinventoryapp.dataapi.session.GuestShares
import ch.brickinventoryapp.dataapi.session.SessionStore
import ch.brickinventoryapp.dataapi.session.UnsentEdits
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton

/**
 * What the session does across screens: catch up on sign-in and sign-out,
 * load account settings and theme. Scopes read the
 * [Session]; only these steps are allowed to trigger it.
 */
public interface SessionRepository {
    /** Starts following the store and the server's signals; a second call does nothing. */
    public fun launch()

    /**
     * The job lets a server change wait until everything is gone; [guestShares] says whether received shares go too,
     * [unsent] whether edits the server has not got go as well — only where the person decided that.
     */
    public fun logout(guestShares: GuestShares = GuestShares.KEEP, unsent: UnsentEdits = UnsentEdits.KEEP): Job

    /**
     * Runs [step], which stores a new sign-in, once no sign-out is running: its late steps would otherwise delete the
     * new access's keys and report the new session as signed out.
     */
    public suspend fun signIn(step: suspend () -> Unit)

    /** The second factor is confirmed: load now what the server refused with 403 without it. */
    public fun secondFactorConfigured()

    /** Account settings and theme; the theme comes from /settings/theme. */
    public fun loadSettings()

    /** The household accounts decide whether and with which entries the account filter appears. */
    public fun loadMembers()

    /** One query for gallery and parts, so both show the same state. */
    public fun fetchStorageLocations()
}

/**
 * A singleton in the app's scope instead of an activity ViewModel: the session lives as long as the process,
 * and a 401 during a rotation or without a visible activity must not go unheard. It only decides when the
 * steps of [AccountSync], [LoginFollowUp] and [SessionSignals] run.
 */
@Singleton
// The session's single entry point: each collaborator is one phase it starts (sync, follow-up, sign-out),
// so their order is decided here and not by whoever would hold the parts.
public class SessionService @Inject constructor(
    private val prefs: SessionStore,
    private val signals: SessionSignals,
    private val accountSync: AccountSync,
    private val followUp: LoginFollowUp,
    private val logoutProcess: LogoutProcess,
    private val addresses: AddressRules,
    @param:ApplicationScope private val scope: CoroutineScope,
    private val clock: Clock,
) : SessionRepository {

    private val started = AtomicBoolean(false)

    /** Sign-outs and sign-ins take turns, in the order they were asked for. */
    private val turn = Mutex()

    override fun launch() {
        if (!started.compareAndSet(false, true)) return
        signals.reportFailedRedemption()
        scope.launch { turn.withLock { catchUnlessCancelled { logoutProcess.finishOpen() } } }
        // The session reads currency and theme from the store (AccountValues); here
        // only the server is asked whether the theme has changed.
        scope.launch {
            launch { accountSync.design() }
            accountSync.trackServerStart()
        }
        scope.launch { followLogin() }
        scope.launch { accountSync.followLanguage() }
        scope.launch { signals.signOutOnExpiry { logout() } }
        scope.launch { signals.followRights() }
        scope.launch { signals.reportRefusedBinding() }
    }

    /**
     * Only a real change of address or token triggers a reload. A dedicated scope
     * per sign-in, which the next change cancels: a late response from the
     * old account would otherwise write into the new session.
     */
    private suspend fun followLogin() {
        combine(prefs.serverUrl, prefs.authToken) { url, token -> url to token }
            .distinctUntilChanged()
            .collectLatest { (url, token) -> coroutineScope { login(this, url, token) } }
    }

    private suspend fun login(login: CoroutineScope, url: String, token: String) {
        accountSync.loginChanged(url, token.isNotBlank())
        if (token.isNotBlank() && prefs.loginExpired()) {
            signals.loginTooOld()
            logout()
            return
        }
        // An old http address leads into setup (startTarget); requests
        // there would only fail and fill the bar with network errors.
        if (token.isNotBlank() && url.isNotBlank() &&
            !addresses.plaintextLegacyStock(url)
        ) {
            login.launch {
                val user = accountSync.adopt()
                // The swap cannot extend the hard end (the app's 90 days or the server's); only a new sign-in can.
                if (prefs.loginExpiresSoon() || tokenEndsSoon(user?.tokenEndsAt, clock.now())) {
                    signals.loginEndsSoon()
                }
            }
            followUp.start(login)
            accountSync.settings(login)
            followUp.warm()
        }
    }

    override fun secondFactorConfigured() {
        accountSync.secondFactorDone()
        followUp.start(scope)
        loadSettings()
    }

    /** [Session.logouts] starts a new SessionScope in the app; it replaces every screen ViewModel. */
    override fun logout(guestShares: GuestShares, unsent: UnsentEdits): Job = scope.launch {
        turn.withLock { signals.loggedOut(logoutProcess.execute(guestShares, unsent)) }
        // Signed out, the server answers with its default theme.
        scope.launch { accountSync.design() }
    }

    override suspend fun signIn(step: suspend () -> Unit): Unit = turn.withLock {
        // What a broken sign-out left behind goes before the new account writes, or a later start would take its data.
        catchUnlessCancelled { logoutProcess.finishOpen() }
        step()
    }

    override fun loadMembers(): Unit = followUp.members(scope)

    override fun fetchStorageLocations(): Unit = followUp.storageLocations(scope)

    override fun loadSettings(): Unit = accountSync.settings(scope)
}
