package ch.brickinventoryapp.dataremote.token

import ch.brickinventoryapp.dataapi.session.Credentials
import ch.brickinventoryapp.dataapi.session.LoginState
import ch.brickinventoryapp.dataremote.device.TokenAdoption
import ch.brickinventoryapp.dataremote.device.TokenMirror
import ch.brickinventoryapp.dataremote.redemption.RedemptionPlanner
import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.network.util.NetworkPolicy
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.concurrent.CopyOnWriteArrayList
import javax.inject.Inject
import javax.inject.Provider
import javax.inject.Singleton

/**
 * The face the other modules see of the account's server, token, origin and name. The state lives in [TokenParts];
 * here stays what needs several parts at once (server switch) or is part of the public face. Cache scope,
 * redemption job and sign-out are bound from their parts directly (DataModule, LocalModule).
 */
@Singleton
public class TokenStore @Inject constructor(
    private val parts: TokenParts,
    /** For a token that a server switch discards without it having been readable (saveServerUrl). */
    private val redemption: Provider<RedemptionPlanner>,
) : TokenMirror, TokenAdoption, Credentials, LoginState {
    internal companion object : TokenPreferenceKeys by TokenKeys {
        /**
         * Stands in the mirror while the device is locked: not blank (signed in stays signed in),
         * but never a token. The interceptor refuses it (client/ServerClient) instead of sending it.
         */
        internal const val TOKEN_WIPED = "\u0000gesperrt"

        /**
         * Until then a plaintext date of older versions is still taken over; afterwards every sign-in
         * still valid carries the sealed one, and a missing one means: tampered, sign in anew.
         */
        internal const val LEGACY_DATE_UNTIL = 1_811_808_000_000L // 2027-06-01: older ones ran out after 180 days

        internal val ADDRESS = Info(SERVER_URL_SECRET, SERVER_URL_ENC, SERVER_URL)
        internal val NAME = Info(USERNAME_SECRET, USERNAME_ENC, USERNAME)
        internal val ORIGIN = Info(TOKEN_ORIGIN_SECRET, null, TOKEN_ORIGIN)
    }

    private val details = parts.details
    private val disk = parts.disk
    private val tokenLimit = parts.tokenLimit
    private val mirrors = parts.mirrors
    private val writer = parts.writer

    public val serverUrl: Flow<String> = disk.serverUrl

    /** The bearer token in plaintext; a locked keystore is waited for and caught up on. */
    public val authToken: Flow<String> = disk.token
    public val username: Flow<String> = parts.username

    override val serverUrlState: StateFlow<String?> = mirrors.serverUrl
    override val authTokenState: StateFlow<String?> = mirrors.token.state

    /** Empty = legacy stock without binding; then the registered server applies. */
    override val tokenOriginState: StateFlow<String?> = mirrors.origin

    // Only in memory: a pairing the process does not survive is aborted.
    private val _pairingTarget = MutableStateFlow<String?>(null)
    override val pairingTargetState: StateFlow<String?> = _pairingTarget.asStateFlow()
    public fun pairingTarget(url: String?) {
        _pairingTarget.value = url
    }

    /** For the interceptor on OkHttp threads: at cold start waits at most 5 s for the disk. */
    override fun waitOnStart(): Unit = mirrors.waitOnStart()

    /**
     * The token as it applies now: `authToken` lags behind the write, so SSE, CSV, PDF and the alert
     * worker read memory first; otherwise a fetch right after sign-in would go out without a token.
     */
    override suspend fun tokenNow(): String = mirrors.token.now()

    /** The same rule for the server address — for the same reason. */
    override suspend fun serverUrlNow(): String = mirrors.serverUrlNow()

    public suspend fun saveServerUrl(url: String) {
        // Normalize: lowercase scheme (http/https), trim trailing slash
        val normalized = lowercaseScheme(url.trim().trimEnd('/'))
        // First into memory, then onto disk (see serverUrlState).
        // A different server ends the session: the token belongs to the old one.
        val newOrigin: suspend () -> Boolean = {
            val different = !NetworkPolicy.sameServer(serverUrlNow(), normalized)
            // Running calls belong to the old server; their responses should no longer trigger anything.
            if (different) serverSwitchListener.forEach { it() }
            different
        }
        tokenLimit.write(newSession = newOrigin) {
            // Decided via the disk, not via memory: with a locked
            // keystore memory reports "", but the token is still there (VaultFinding).
            val plate = disk.readPrefs()
            // Before everything else: if it cannot be stored, everything stays with the old server.
            val address = details.encrypt(ADDRESS, normalized)
            val oldAddress = serverUrlNow()
            val origin = details.value(plate, ORIGIN) ?: mirrors.origin.value ?: oldAddress
            val hasToken = plate[AUTH_TOKEN_ENC] != null || tokenNow().isNotBlank()
            val other = hasToken &&
                (
                    !NetworkPolicy.sameOrigin(origin, normalized) ||
                        !NetworkPolicy.sameServer(oldAddress, normalized)
                    )
            if (other) {
                parts.redemptions.orphaned(plate, oldAddress)?.let { catchUnlessCancelled { redemption.get().scheduleWork(it) } }
                mirrors.token.set("")
                mirrors.setOrigin(null)
            }
            mirrors.setServerUrl(normalized)
            disk.edit {
                it.set(ADDRESS, address)
                if (other) it.removeAccount()
            }
        }
    }

    /**
     * Store the token, only encrypted now. The old plaintext entry is removed in the same
     * step — otherwise it would stay readable, and the encryption would be decoration.
     */
    public suspend fun saveAuthToken(token: String): Unit = writer.signedIn(token)

    /** After the device lock wiped the token from memory: read it again. */
    override fun restoreAfterLock(): Unit = mirrors.token.restore()

    /** For the guard (di/ServerGuard): the generation, read before the token. */
    override fun tokenGeneration(): Long = tokenLimit.generation

    private val serverSwitchListener = CopyOnWriteArrayList<() -> Unit>()

    /** The server clients cancel their calls when switching to a different origin (client/ServerClient). */
    override fun onServerSwitch(listener: () -> Unit) { serverSwitchListener += listener }

    override suspend fun tokenStatus(): TokenStatus = writer.status()

    /** Store the swapped token only if nothing else happened since the swap began. */
    override suspend fun replaceSwappedToken(before: TokenStatus, newValue: String, requestOrigin: String?): Boolean =
        writer.replaceSwapped(before, newValue, requestOrigin)

    /**
     * Is the sign-in older than [TOKEN_MAX_DURATION_DAYS]? Without a date that matches the
     * token (deleted, altered, copied) it counts as expired: otherwise removing it would
     * restart the clock. Locked it cannot be read; then it is checked on the next start.
     */
    public suspend fun loginExpired(now: Long = Clock.System.now()): Boolean =
        parts.signIn.expired(tokenNow().ifBlank { return false }, now, ::tokenNow)

    /** Less than [LOGIN_WARNING_DAYS] left: the session asks for a new sign-in in time. */
    public suspend fun loginExpiresSoon(now: Long = Clock.System.now()): Boolean =
        parts.signIn.expiresSoon(tokenNow().ifBlank { return false }, now)

    /**
     * At start: remove an old plaintext token (never adopt it; one signs in anew) and rekey an old ciphertext.
     * @return true if a plaintext token was removed.
     */
    override suspend fun adoptOldToken(): Boolean = parts.legacy.adoptOldToken()

    /** Right after unlocking (BrickInventoryApp, ACTION_USER_PRESENT); see [LegacyTokenTakeover]. */
    override suspend fun levelTokenHigh(): Unit = parts.legacy.levelTokenHigh()

    public suspend fun saveUsername(name: String) {
        val secret = details.encrypt(NAME, name)
        disk.edit { it.set(NAME, secret) }
    }
}
