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
import ch.brickinventoryapp.security.VaultFinding
import ch.brickinventoryapp.security.pinKey
import ch.brickinventoryapp.security.readPatient
import ch.brickinventoryapp.security.readToken
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.consumeEach
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.transformLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Provider
import javax.inject.Singleton

/**
 * Server, token, origin and generation of the account plus the interceptor's in-memory mirrors; every token write
 * runs here under a [TokenLimit]. Details, sign-in date and legacy takeover hold no mirror state, so they live apart.
 */
@Singleton
public class TokenStore @Inject constructor(
    private val dataStore: DataStore<Preferences>,
    private val vault: TokenEncryption,
    /** Pins for the invalidation job and the one-time cleanup tasks at start. */
    private val device: DevicesStore,
    /** The mirrors run as long as the app lives. */
    @param:ApplicationScope private val prefsScope: CoroutineScope,
    /** Screen off with a secure lock: the token leaves the interceptor's mirror (wipeTokenMirror). */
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

        private val ADDRESS = Info(SERVER_URL_SECRET, SERVER_URL_ENC, SERVER_URL)
        private val NAME = Info(USERNAME_SECRET, USERNAME_ENC, USERNAME)
        private val ORIGIN = Info(TOKEN_ORIGIN_SECRET, null, TOKEN_ORIGIN)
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

    public val serverUrl: Flow<String> = details.flow(ADDRESS).map(::lowercaseScheme)

    /**
     * The bearer token in plaintext, only from the encrypted value ([AUTH_TOKEN] never applies).
     * A locked keystore is waited for and caught up on (util/VaultFinding.readToken).
     */
    @OptIn(ExperimentalCoroutinesApi::class)
    public val authToken: Flow<String> = dataStore.data.map { prefs -> prefs[AUTH_TOKEN_ENC] }
        .distinctUntilChanged()
        .transformLatest { secret -> readToken(vault, secret, null, report = { emit(it) }, wait = pauseUntilUnlock, lock = lock) }
    public val username:  Flow<String> = details.flow(NAME)

    // Mirrors for the OkHttp interceptor, which must not block on its threads: a synchronous
    // .value read per request. Memory leads and the DataStore follows, since the sign-in fires
    // fetches at once; null = not read yet (only briefly at cold start).
    private val _serverUrlState = MutableStateFlow<String?>(null)
    override val serverUrlState: StateFlow<String?> = _serverUrlState.asStateFlow()
    private val _authTokenState = MutableStateFlow<String?>(null)
    override val authTokenState: StateFlow<String?> = _authTokenState.asStateFlow()
    private val _tokenOriginState = MutableStateFlow<String?>(null)

    /** Empty = legacy stock without binding; then the registered server applies. */
    override val tokenOriginState: StateFlow<String?> = _tokenOriginState.asStateFlow()

    // Only in memory: a pairing the process does not survive is aborted.
    private val _pairingTarget = MutableStateFlow<String?>(null)
    override val pairingTargetState: StateFlow<String?> = _pairingTarget.asStateFlow()
    public fun pairingTarget(url: String?) {
        _pairingTarget.value = url
    }

    // Three mirrors (address, token, origin) and the cleanup at start: only after all four may
    // the first connection go.
    private val readStart = CountDownLatch(4)

    /** Lock and generation for all writes of the token (data/TokenSwap). Before init: the mirrors need them. */
    private val tokenLimit = TokenLimit()
    private val signIn = SignInExpiry(device, dataStore, tokenLimit)

    // One restore at a time, but a request arriving during a run is kept for one more pass: a run
    // that has just seen the keystore locked ends without writing, and dropping the unlock that
    // came meanwhile would leave the placeholder in the mirror until some later request.
    private val restoreRequests = Channel<Unit>(Channel.CONFLATED)

    /** For the interceptor on OkHttp threads: at cold start waits at most 5 s for the disk. */
    override fun waitOnStart() {
        readStart.await(5, TimeUnit.SECONDS)
    }

    private fun <R, T> mirror(
        raw: (Preferences) -> R,
        target: MutableStateFlow<T?>,
        set: (T) -> Unit = { target.value = it },
        read: suspend (R, suspend (T) -> Unit) -> Unit,
    ) = prefsScope.launch {
        tokenLimit.mirror(dataStore.data, { dataStore.data.first() }, raw, read, set, onRead = readStart::countDown)
    }

    /**
     * The token as it applies now: `authToken` lags behind the write, so SSE, CSV, PDF and the alert
     * worker read memory first and the disk only at cold start; otherwise a fetch right after
     * sign-in would go out without a token.
     */
    override suspend fun tokenNow(): String = _authTokenState.value?.takeUnless { it == TOKEN_WIPED } ?: authToken.first()

    /** The same rule for the server address — for the same reason. */
    override suspend fun serverUrlNow(): String = _serverUrlState.value ?: serverUrl.first()

    /** The scope of the response cache (account and token) from the same mirrors; rule in [AccountAreas]. */
    private val areas by lazy { AccountAreas(::serverUrlNow, ::tokenNow, _serverUrlState, _authTokenState, username) }
    override suspend fun accountArea(): String? = areas.now()
    override fun accountAreaFlow(): Flow<String?> = areas.flow()
    override suspend fun cacheArea(): String? = areas.cache()

    init {
        // Catching up from the DataStore: for the cold start and for changes
        // that did not come via the save functions (rekeying at start).
        mirror<List<String?>, String>({ details.raw(it, ADDRESS) }, _serverUrlState) { r, report ->
            readPatient({ details.open(r, ADDRESS) }, null, report = { report(lowercaseScheme(it)) }, pauseUntilUnlock, lock)
        }
        // null = the "" readToken reports for a still-locked keystore: "not yet", not "signed out".
        // At cold start it is the sign-in screen; over the placeholder or a token it would send every
        // request while locked without one. Missing or gone ciphertext still clears the mirror.
        // Locked, a disk value read late (right after sign-in, or rekeyed) stays out of memory:
        // only the unlock (restoreAfterLock) brings the token back. Signed out still clears it.
        mirror<String?, String?>(
            { it[AUTH_TOKEN_ENC] },
            _authTokenState,
            set = {
                val now = _authTokenState.value
                _authTokenState.value = when {
                    now == TOKEN_WIPED && !it.isNullOrEmpty() -> TOKEN_WIPED
                    else -> it ?: now.takeUnless { v -> v.isNullOrEmpty() } ?: ""
                }
            },
        ) { secret, report ->
            if (secret == null) return@mirror report("")
            var last: VaultFinding? = null
            readPatient(
                { vault.open(secret).also { last = it } },
                null,
                report = { report(it.takeUnless { last == VaultFinding.LockedState }) },
                pauseUntilUnlock,
                lock
            )
        }
        mirror<List<String?>, String?>({ details.raw(it, ORIGIN) }, _tokenOriginState) { r, report ->
            readPatient({ details.open(r, ORIGIN) }, null, report = { report(it.ifEmpty { null }) }, pauseUntilUnlock, lock)
        }
        prefsScope.launch {
            restoreRequests.consumeEach {
                catchUnlessCancelled restore@{
                    if (_authTokenState.value != TOKEN_WIPED) return@restore
                    // readToken reports "" after a few seconds of a still-locked keystore: "not yet",
                    // not "signed out". Taken as the token, the mirror would stay empty for the rest of
                    // the process (every request 401, the session-expired hint), because the unlock only
                    // restores a placeholder. So keep it; the unlock or the next request reads again.
                    val token = authToken.first().ifEmpty {
                        when (val f = dataStore.data.first()[AUTH_TOKEN_ENC]?.let(vault::open)) {
                            is VaultFinding.Readable -> f.plaintext
                            VaultFinding.LockedState -> return@restore
                            VaultFinding.Gone, null -> ""
                        }
                    }
                    tokenLimit.write<Unit>(newSession = { false }) {
                        if (_authTokenState.value == TOKEN_WIPED) _authTokenState.value = token
                    }
                }
            }
        }
        lockWipe.register(::wipeTokenMirror) {
            unlocks.value++
        restoreAfterLock()
        }
        prefsScope.launch {
            try {
                device.prepareBefore()
                catchUnlessCancelled { legacy.bindOrigin(details, ADDRESS, ORIGIN) { _tokenOriginState.value = it } }
                catchUnlessCancelled { dataStore.edit { details.adoptDetails(it, listOf(ADDRESS, NAME, ORIGIN)) } }
                // Cleaning up is secondary: if it fails, the app starts anyway.
                catchUnlessCancelled { dataStore.edit { PlaintextRemainder.remove(it) } }
            } finally {
                readStart.countDown()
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
            val origin = details.value(plate, ORIGIN) ?: _tokenOriginState.value ?: oldAddress
            val hasToken = plate[AUTH_TOKEN_ENC] != null || tokenNow().isNotBlank()
            val other = hasToken &&
                (
                    !NetworkPolicy.sameOrigin(origin, normalized) ||
                    !NetworkPolicy.sameServer(oldAddress, normalized)
                )
            if (other) {
                orphanedToken(plate, oldAddress)?.let { catchUnlessCancelled { redemption.get().scheduleWork(it) } }
                _authTokenState.value = ""
                _tokenOriginState.value = null
            }
            _serverUrlState.value = normalized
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
    public suspend fun saveAuthToken(token: String): Unit = tokenLimit.write {
        writeToken(token, NetworkPolicy.origin(serverUrlNow()), loggedInAt = System.currentTimeMillis())
    }

    /**
     * FIRST into memory: the caller fires the first requests immediately afterwards,
     * and the interceptor reads the value synchronously. [loggedInAt] only
     * on a sign-in: a swap carries the date of [previousToken] over to the new one.
     */
    private suspend fun writeToken(token: String, origin: String?, loggedInAt: Long?, previousToken: String? = null) {
        // Encrypt first: if it fails (locked), memory and disk still stand at the old values.
        val secret = vault.encrypt(token)
        val originSecret = origin?.let { details.encrypt(ORIGIN, it) }
        val datum = loggedInAt ?: previousToken?.let { old ->
            (signIn.read(dataStore.data.first(), old, System.currentTimeMillis()) as? LoginStatus.At)?.ms
        }
        // Not carried over (tampered): the old seal stays, does not match, and the next start signs out.
        val sealed = datum?.let { signIn.seal(it, token) }
        _tokenOriginState.value = origin
        _authTokenState.value = token
        dataStore.edit {
            it[AUTH_TOKEN_ENC] = secret
            it.remove(AUTH_TOKEN)
            if (originSecret != null) it.set(ORIGIN, originSecret) else it.remove(ORIGIN)
            if (sealed != null) {
                it[SIGNED_IN_SECRET] = sealed
            it.remove(SIGNED_IN_AT)
            }
        }
    }

    /** Screen off with a secure lock: the interceptor gets a placeholder until unlocking. */
    private fun wipeTokenMirror() {
        prefsScope.launch {
            tokenLimit.write<Unit>(newSession = { false }) {
                if (!_authTokenState.value.isNullOrBlank()) _authTokenState.value = TOKEN_WIPED
            }
        }
    }

    /** Reads the token from disk again; locked, readToken waits for unlocking. */
    override fun restoreAfterLock() {
        if (_authTokenState.value == TOKEN_WIPED) restoreRequests.trySend(Unit)
    }

    /** For the guard (di/ServerGuard): the generation, read before the token. */
    override fun tokenGeneration(): Long = tokenLimit.generation

    private val serverSwitchListener = CopyOnWriteArrayList<() -> Unit>()

    /** The server clients cancel their calls when switching to a different origin (client/ServerClient). */
    override fun onServerSwitch(listener: () -> Unit) { serverSwitchListener += listener }

    /** For the swap: origin as in the guard — without binding none, then nothing swaps. */
    override suspend fun tokenStatus(): TokenStatus {
        val origin = _tokenOriginState.value ?: details.value(dataStore.data.first(), ORIGIN)
        return TokenStatus(tokenNow(), origin, tokenLimit.generation)
    }

    /** Store the swapped token only if nothing else happened since the swap began. */
    override suspend fun replaceSwappedToken(before: TokenStatus, newValue: String, requestOrigin: String?): Boolean =
        tokenLimit.replaceIf(before, requestOrigin, ::tokenStatus) {
            writeToken(newValue, requestOrigin, loggedInAt = null, previousToken = before.token)
        }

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
        _authTokenState.value = ""
        _tokenOriginState.value = null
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
