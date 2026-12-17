package ch.brickinventoryapp.state.session

import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.account.ManagementRepository
import ch.brickinventoryapp.dataapi.session.SecondFactorRequired
import ch.brickinventoryapp.dataapi.session.SessionStore
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.model.domain.AccountOwner
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * What the session reads for the signed-in account: account, settings, theme,
 * language and the server's start-up. The steps only write into [Session];
 * SessionService decides when they run and in which scope.
 */
public class AccountSync @Inject constructor(
    private val account: AccountRepository,
    private val admin: ManagementRepository,
    private val prefs: SessionStore,
    private val session: Session,
    private val secondFactorRequired: SecondFactorRequired,
) {

    public fun loginChanged(url: String, loggedIn: Boolean): Unit = session.loginChanged(url, loggedIn)

    public suspend fun followLanguage() {
        prefs.language.collect { session.languageChanged(it) }
    }

    /** Admin right and second-factor requirement from /auth/me; null without a response. */
    public suspend fun adopt(): AccountOwner? = session.adoptAccount(account, secondFactorRequired)

    public fun secondFactorDone(): Unit = secondFactorRequired.done()

    public fun settings(scope: CoroutineScope) {
        scope.launch { session.loadSettings(account) }
        scope.launch { design() }
    }

    /** Signed in, the account's theme, otherwise the default; on error the remembered one stays. */
    public suspend fun design() {
        if (prefs.serverUrlNow().isBlank()) return
        val r = account.getAppTheme()
        if (r is Outcome.Success) r.data.effective?.let(session::setDesign)
    }

    /** No time limit: the server's first start can take many minutes. */
    public suspend fun trackServerStart() {
        if (prefs.serverUrlNow().isBlank()) return
        while (true) {
            val r = admin.getStartupStatus()
            if (r !is Outcome.Success || r.data.ready) {
                session.serverStartChanged(null)
                return
            }
            session.serverStartChanged(r.data)
            delay(SERVER_START_TICK_MS)
        }
    }

    private companion object {
        const val SERVER_START_TICK_MS = 2000L
    }
}

/**
 * What the scopes show after a sign-in: filter, accounts, locations and the gallery
 * go into the store, and the image cache is warmed. The session triggers the steps,
 * the scopes display the result.
 */
public class LoginFollowUp @Inject constructor(
    private val viewport: FilterSource,
    private val sync: StockReconciliation,
    private val prewarm: WarmUp,
) {

    public fun start(scope: CoroutineScope) {
        scope.launch { viewport.loadFilter() }
        members(scope)
        storageLocations(scope)
        scope.launch { viewport.loadOwnLocations() }
        scope.launch { sync.sets() }
    }

    public fun members(scope: CoroutineScope) {
        scope.launch { viewport.loadMembers() }
    }

    public fun storageLocations(scope: CoroutineScope) {
        scope.launch { viewport.fetchStorageLocations() }
    }

    public fun warm(): Unit = prewarm.kick()
}
