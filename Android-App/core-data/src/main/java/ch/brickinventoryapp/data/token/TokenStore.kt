package ch.brickinventoryapp.data.token

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import ch.brickinventoryapp.data.cache.CacheOwner
import ch.brickinventoryapp.data.device.DevicesStore
import ch.brickinventoryapp.data.device.PlaintextRemainder
import ch.brickinventoryapp.data.device.SessionEnd
import ch.brickinventoryapp.data.device.TokenAdoption
import ch.brickinventoryapp.data.device.TokenMirror
import ch.brickinventoryapp.data.redemption.RedemptionJob
import ch.brickinventoryapp.data.redemption.RedemptionPlanner
import ch.brickinventoryapp.data.redemption.RedemptionSource
import ch.brickinventoryapp.dataapi.session.Credentials
import ch.brickinventoryapp.dataapi.session.LoginState
import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.util.DeviceLock
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.network.util.NetworkPolicy
import ch.brickinventoryapp.security.TokenEncryption
import ch.brickinventoryapp.security.pinKey
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.CopyOnWriteArrayList
import javax.inject.Inject
import javax.inject.Provider
import javax.inject.Singleton

/**
 * The account's server, token, origin and name on disk, and the face the other modules see. Every token write runs
 * under one [TokenLimit]; the in-memory mirrors with lock and restore live in [TokenMirrors], sign-in and swap
 * writes in [TokenWriter].
 */
@Singleton
public class TokenStore @Inject constructor(
    private val dataStore: DataStore<Preferences>,
    private val vault: TokenEncryption,
    /** Pins for the invalidation job and the one-time cleanup tasks at start. */
    private val device: DevicesStore,
    /** The mirrors run as long as the app lives. */
    @param:ApplicationScope private val prefsScope: CoroutineScope,
    /** Screen off with a secure lock: the token leaves the interceptor's mirror (LockedToken.wipe). */
    private val lockWipe: LockWipe = LockWipe(),
    /** Locked, reading the token waits; before [redemption], since a trailing lambda means the scheduler. */
    private val lock: DeviceLock = DeviceLock { false },
    /** For a token that a server switch discards without it having been readable (saveServerUrl). */
    private val redemption: Provider<RedemptionPlanner> = Provider { RedemptionPlanner {} },
) : TokenMirror, TokenAdoption, CacheOwner, RedemptionSource, Credentials, LoginState, SessionEnd {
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
        private val NAME = Info(USERNAME_SECRET, USERNAME_ENC, USERNAME)
        internal val ORIGIN = Info(TOKEN_ORIGIN_SECRET, null, TOKEN_ORIGIN)
    }

    /** Counts unlocks (LockWipe.restore after ACTION_USER_PRESENT). */
    private val unlocks = MutableStateFlow(0L)

    /** readPatient's pause, cut short by an unlock: locked it retries only every 30 s otherwise. */
    private val pauseUntilUnlock: suspend (Long) -> Unit = { ms ->
        val seen = unlocks.value
        withTimeoutOrNull(ms) { unlocks.first { it != seen } }
    }

    private val details = TokenDetails(dataStore, device, pauseUntilUnlock, lock)
    private val legacy = LegacyTokenTakeover(dataStore, vault)
    private val disk = TokenDisk(dataStore, vault, details, pauseUntilUnlock, lock)

    /** Lock and generation for all writes of the token (data/TokenSwap). */
    private val tokenLimit = TokenLimit()
    private val signIn = SignInExpiry(device, dataStore, tokenLimit)
    private val mirrors = TokenMirrors(disk, tokenLimit, prefsScope)
    private val writer = TokenWriter(disk, mirrors, tokenLimit, signIn)

    public val serverUrl: Flow<String> = disk.serverUrl

    /** The bearer token in plaintext; a locked keystore is waited for and caught up on. */
    public val authToken: Flow<String> = disk.token
    public val username:  Flow<String> = details.flow(NAME)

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

    /** The scope of the response cache (account and token) from the same mirrors; rule in [AccountAreas]. */
    private val areas by lazy { AccountAreas(::serverUrlNow, ::tokenNow, mirrors.serverUrl, mirrors.token.state, username) }
    override suspend fun accountArea(): String? = areas.now()
    override fun accountAreaFlow(): Flow<String?> = areas.flow()
    override suspend fun cacheArea(): String? = areas.cache()

    init {
        mirrors.start()
        lockWipe.register(mirrors.token::wipe) {
            unlocks.value++
            mirrors.token.restore()
        }
        prefsScope.launch {
            try {
                device.prepareBefore()
                catchUnlessCancelled { legacy.bindOrigin(details, ADDRESS, ORIGIN) { mirrors.setOrigin(it) } }
                catchUnlessCancelled { dataStore.edit { details.adoptDetails(it, listOf(ADDRESS, NAME, ORIGIN)) } }
                // Cleaning up is secondary: if it fails, the app starts anyway.
                catchUnlessCancelled { dataStore.edit { PlaintextRemainder.remove(it) } }
            } finally {
                mirrors.cleanupDone()
            }
        }
    }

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
            val plate = dataStore.data.first()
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
                orphanedToken(plate, oldAddress)?.let { catchUnlessCancelled { redemption.get().scheduleWork(it) } }
                mirrors.token.set("")
                mirrors.setOrigin(null)
            }
            mirrors.setServerUrl(normalized)
            dataStore.edit {
                it.set(ADDRESS, address)
                if (other) {
                    it.remove(AUTH_TOKEN)
                    it.remove(AUTH_TOKEN_ENC)
                    it.remove(ORIGIN)
                    it.remove(NAME)
                    it.remove(SIGNED_IN_AT)
                    it.remove(SIGNED_IN_SECRET)
                }
            }
        }
    }

    /**
     * The job for a token that is discarded without sign-out: only a readable session
     * is signed out (LoginViewModel). The job needs no plaintext and
     * goes to the server of the binding, never to the new one.
     */
    private fun orphanedToken(plate: Preferences, oldAddress: String): RedemptionJob? {
        val secret = plate[AUTH_TOKEN_ENC] ?: return null
        val origin = details.value(plate, ORIGIN) ?: NetworkPolicy.origin(oldAddress)
        if (oldAddress.isBlank() || origin == null || origin != NetworkPolicy.origin(oldAddress)) return null
        return RedemptionJob(oldAddress, secret, pinKey(oldAddress)?.let(device::pin), origin)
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
    public suspend fun loginExpired(now: Long = System.currentTimeMillis()): Boolean =
        signIn.expired(tokenNow().ifBlank { return false }, now, ::tokenNow)

    /** Less than [LOGIN_WARNING_DAYS] left: the session asks for a new sign-in in time. */
    public suspend fun loginExpiresSoon(now: Long = System.currentTimeMillis()): Boolean =
        signIn.expiresSoon(tokenNow().ifBlank { return false }, now)

    /**
     * At start: remove an old plaintext token (never adopt it; one signs in anew) and rekey an old ciphertext.
     * @return true if a plaintext token was removed.
     */
    override suspend fun adoptOldToken(): Boolean = legacy.adoptOldToken()

    /** Right after unlocking (BrickInventoryApp, ACTION_USER_PRESENT); see [LegacyTokenTakeover]. */
    override suspend fun levelTokenHigh(): Unit = legacy.levelTokenHigh()

    public suspend fun saveUsername(name: String) {
        val secret = details.encrypt(NAME, name)
        dataStore.edit { it.set(NAME, secret) }
    }

    /** The ciphertext as stored, only for the server of its binding; never in plaintext. */
    override suspend fun redemptionJob(): RedemptionJob? {
        val plate = dataStore.data.first()
        val secret = plate[AUTH_TOKEN_ENC] ?: return null
        val server = serverUrlNow().ifBlank { return null }
        val origin = details.value(plate, ORIGIN) ?: return null
        if (origin != NetworkPolicy.origin(server)) return null
        return RedemptionJob(server, secret, pinKey(server)?.let(device::pin), origin)
    }

    override suspend fun clearSession(): Unit = tokenLimit.write<Unit> {
        mirrors.token.set("")
        mirrors.setOrigin(null)
        dataStore.edit {
            // BOTH keys: if the old one remained, one would be signed in again via the legacy stock
            // after sign-out.
            it.remove(AUTH_TOKEN)
            it.remove(AUTH_TOKEN_ENC)
            it.remove(ORIGIN)
            it.remove(NAME)
            it.remove(SIGNED_IN_AT)
            it.remove(SIGNED_IN_SECRET)
            // The price alert's mark belongs to the account; the next one would otherwise get its state.
            it.remove(DevicesStore.ALARM_BRAND)
        }
    }
}
