package ch.brickinventoryapp.state.session

import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.account.AccountSettingsRepository
import ch.brickinventoryapp.dataapi.session.SecondFactorRequired
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.domain.AccountOwner
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.StartStateView
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.update
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The app's session: server, sign-in, account settings. It is only changed
 * via these named steps; a generic „change“ would let every screen set
 * arbitrary fields, and nobody would know anymore who overwrote the currency.
 */
public interface Session {
    public val state: StateFlow<AppUiState>

    /**
     * False until address and token were read from the store once. Before that, [state] says „no server“
     * for every user; whoever picks a start screen from it waits for this.
     */
    public val loginKnown: StateFlow<Boolean>

    /**
     * Counts the sign-outs. A state instead of an event: a collector that
     * wasn't running right then would miss an event; a counter it reads the next time around.
     */
    public val logouts: StateFlow<Long>

    /** Sign-in succeeded; the admin right holds until the next response from /auth/me. */
    public fun loggedIn(admin: Boolean)

    /** Set by [loggedIn] only, not by a stored token at app start. */
    public val keyBinding: KeyBindingDue

    /** Address and token have changed (SessionService follows the store). */
    public fun loginChanged(serverUrl: String, loggedIn: Boolean)

    /** /auth/me has named the admin right. */
    public fun adminChanged(admin: Boolean)

    /** The server has stored the account's currency and condition. */
    public fun settingsSaved(currency: CurrencyCode, priceCondition: Condition)

    /** The account's settings from the server; the condition is the resolved one (user → global → „N“). */
    public fun settingsLoaded(
        currency: CurrencyCode,
        priceCondition: Condition,
        defaultPriceCondition: Condition,
        userDefaultCondition: Condition?
    )

    /** A server response names the account's currency (e.g. the valuation). */
    public fun currencyAdopted(currency: CurrencyCode)

    public fun languageChanged(language: String)

    /** The effective theme, e.g. after a choice in the account; it goes into the store, the state follows it. */
    public fun setDesign(theme: Design)

    /** The server's startup state, as long as it isn't ready; null means through or not reachable. */
    public fun serverStartChanged(state: StartStateView?)

    /**
     * The server stays set up — signed out doesn't mean „different server“.
     * The theme stays until the server's default arrives; otherwise „classic“ would flash up.
     */
    public fun loggedOut()
}

/**
 * A singleton and not a field of a ViewModel, because every screen reads the
 * session, but every scope ViewModel only lives as long as its target. It derives
 * currency and theme from [AccountValues]; it holds no copy of its own.
 */
@Singleton
public class SessionState @Inject constructor(
    private val values: AccountValues,
    @ApplicationScope scope: CoroutineScope,
) : Session {

    private val _state = MutableStateFlow(AppUiState(currency = values.currency.value, appTheme = values.design.value))

    // The session's own steps update the state at once; only currency and theme arrive
    // from the store, which writes asynchronously anyway.
    override val state: StateFlow<AppUiState> = _state.asStateFlow()

    init {
        combine(values.currency, values.design, ::Pair)
            .onEach { (currency, theme) -> _state.update { it.copy(currency = currency, appTheme = theme) } }
            .launchIn(scope)
    }

    private val _loginKnown = MutableStateFlow(false)
    override val loginKnown: StateFlow<Boolean> = _loginKnown.asStateFlow()

    private val _logouts = MutableStateFlow(0L)
    override val logouts: StateFlow<Long> = _logouts.asStateFlow()

    override val keyBinding: KeyBindingDue = KeyBindingDue()

    override fun loggedIn(admin: Boolean) {
        _state.update { it.copy(isLoggedIn = true, isAdmin = admin) }
        keyBinding.due.value = true
    }

    // The state first: whoever sees loginKnown turn true reads the stored values with it.
    override fun loginChanged(serverUrl: String, loggedIn: Boolean) {
        _state.update { it.copy(serverUrl = serverUrl, isLoggedIn = loggedIn) }
        _loginKnown.value = true
    }

    override fun adminChanged(admin: Boolean): Unit = _state.update { it.copy(isAdmin = admin) }

    override fun settingsSaved(currency: CurrencyCode, priceCondition: Condition) {
        values.setCurrency(currency)
        _state.update { it.copy(priceCondition = priceCondition) }
    }

    override fun settingsLoaded(
        currency: CurrencyCode,
        priceCondition: Condition,
        defaultPriceCondition: Condition,
        userDefaultCondition: Condition?,
    ) {
        values.setCurrency(currency)
        _state.update {
            it.copy(
                priceCondition = priceCondition,
                defaultPriceCondition = defaultPriceCondition,
                userDefaultCondition = userDefaultCondition
            )
        }
    }

    override fun currencyAdopted(currency: CurrencyCode): Unit = values.setCurrency(currency)

    override fun languageChanged(language: String): Unit = _state.update { it.copy(language = language) }

    override fun setDesign(theme: Design): Unit = values.setDesign(theme)

    override fun serverStartChanged(state: StartStateView?): Unit = _state.update { it.copy(startupStatus = state) }

    /** The account's currency no longer applies; the theme stays until the server's default arrives. */
    override fun loggedOut() {
        values.setCurrency(AppUiState().currency)
        _state.update { AppUiState(serverUrl = it.serverUrl, currency = values.currency.value, appTheme = it.appTheme) }
        keyBinding.due.value = false
        _logouts.update { it + 1 }
    }
}

/**
 * Due from a fresh sign-in until [take]. Not `isLoggedIn`: a stored token at app start is also
 * signed in, but the server accepts a device key only within minutes of the sign-in, so every
 * later attempt would only end in its refusal.
 */
public class KeyBindingDue {
    internal val due = MutableStateFlow(false)
    public val isDue: StateFlow<Boolean> = due.asStateFlow()

    /** True exactly once per sign-in, even when an old and a recreated activity both ask. */
    public fun take(): Boolean = due.compareAndSet(expect = true, update = false)
}

/**
 * The account's settings from the server into the session. Not the theme:
 * /settings names the admin's default in app_theme, the account's own comes
 * from /settings/theme (SessionService).
 */
public suspend fun Session.loadSettings(account: AccountSettingsRepository) {
    val r = account.getSettings()
    if (r is Outcome.Success) {
        val e = r.data
        settingsLoaded(e.currency, e.priceState, e.defaultState, e.effectiveState)
    }
}

/**
 * After a 403 `only_admins`: catch up on the admin right from /auth/me. Only
 * from the admin state — repeated 403s (a polling screen) thereby
 * trigger at most one fetch. @return true if the right was lost
 */
public suspend fun Session.followUpRights(account: AccountRepository): Boolean {
    if (!state.value.isAdmin) return false
    val me = account.getMe()
    // Without a response, the 403 stands: the server has just denied the right.
    val admin = me is Outcome.Success && me.data?.admin == true
    adminChanged(admin)
    return !admin
}

/**
 * After signing in: admin right and the requirement for a second factor from /auth/me.
 * /me also answers without a configured factor; this way the setup screen
 * appears before the other requests fail with 403. Without a response, everything stays as it is.
 */
public suspend fun Session.adoptAccount(
    account: AccountRepository,
    factorRequired: SecondFactorRequired,
): AccountOwner? {
    val me = account.getMe()
    if (me !is Outcome.Success) return null
    val user = me.data
    adminChanged(user?.admin == true)
    if (user?.secondFactorRequired == true) factorRequired.report()
    return user
}

/**
 * Does the server's hard end of the token lie within [warnMs]? The server may set a shorter
 * maximum than the app's own 90 days; without a value (older server) it says nothing.
 */
public fun tokenEndsSoon(endsAt: Instant?, now: Long, warnMs: Long = LOGIN_WARNING_MS): Boolean =
    endsAt != null && endsAt.toEpochMilli() - now <= warnMs

/** A week: enough to sign in again at leisure before requests start failing. */
internal const val LOGIN_WARNING_MS = 7L * 24 * 60 * 60 * 1000

/**
 * A failed QR startup while the app is already signed in is not an
 * error: the scanner fired twice, the first run already consumed the one-time
 * token and signed in. Returns the message, or null.
 */
public fun <T : Any> qrError(alreadyLoggedIn: Boolean, message: T): T? =
    if (alreadyLoggedIn) null else message
