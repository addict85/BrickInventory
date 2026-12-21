package ch.brickinventoryapp.dataremote.token

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.MutablePreferences
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import ch.brickinventoryapp.dataremote.token.TokenStore.Companion.ADDRESS
import ch.brickinventoryapp.dataremote.token.TokenStore.Companion.AUTH_TOKEN
import ch.brickinventoryapp.dataremote.token.TokenStore.Companion.AUTH_TOKEN_ENC
import ch.brickinventoryapp.dataremote.token.TokenStore.Companion.ORIGIN
import ch.brickinventoryapp.model.util.DeviceLock
import ch.brickinventoryapp.security.TokenEncryption
import ch.brickinventoryapp.security.VaultFinding
import ch.brickinventoryapp.security.readPatient
import ch.brickinventoryapp.security.readToken
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.transformLatest
import kotlinx.coroutines.launch
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * The account's encrypted values on disk, decrypted as flows. Locked, a read waits for the unlock
 * instead of reporting "signed out" (util/VaultFinding.readToken).
 */
internal class TokenDisk(
    private val dataStore: DataStore<Preferences>,
    private val vault: TokenEncryption,
    private val details: TokenDetails,
    private val pause: () -> suspend (Long) -> Unit,
    private val lock: DeviceLock,
) {
    /** Only from the encrypted value; [AUTH_TOKEN] never applies. Reports "" while the keystore stays locked. */
    @OptIn(ExperimentalCoroutinesApi::class)
    val token: Flow<String> = dataStore.data.map { prefs -> prefs[AUTH_TOKEN_ENC] }
        .distinctUntilChanged()
        .transformLatest { secret -> readToken(vault, secret, null, report = { emit(it) }, wait = pause(), lock = lock) }

    val serverUrl: Flow<String> = details.flow(ADDRESS).map(::lowercaseScheme)

    /** Every state of the stored values, for the mirrors. */
    val changes: Flow<Preferences> get() = dataStore.data

    suspend fun readPrefs(): Preferences = dataStore.data.first()

    suspend fun edit(change: suspend (MutablePreferences) -> Unit) {
        dataStore.edit(change)
    }

    fun encryptToken(token: String): String = vault.encrypt(token)

    fun openToken(secret: String): VaultFinding = vault.open(secret)

    fun encryptDetail(a: Info, value: String): String = details.encrypt(a, value)

    fun detailValue(prefs: Preferences, a: Info): String? = details.value(prefs, a)

    fun rawDetail(prefs: Preferences, a: Info): List<String?> = details.raw(prefs, a)

    fun openDetail(raw: List<String?>, a: Info): VaultFinding = details.open(raw, a)

    /** Reads with the store's lock rules: locked, it waits for the unlock instead of reporting "signed out". */
    suspend fun readPatiently(open: () -> VaultFinding, report: suspend (String) -> Unit) =
        readPatient(open, null, report = report, pause(), lock)
}

/**
 * In-memory mirrors of address, token and origin for the OkHttp interceptor, which reads `.value`
 * synchronously and must not block on disk. Memory leads and the DataStore follows; null means
 * not read yet. The token mirror keeps its lock rules in [LockedToken].
 */
internal class TokenMirrors(
    private val source: TokenDisk,
    private val tokenLimit: TokenLimit,
    private val scope: CoroutineScope,
) {
    private val serverUrlValue = MutableStateFlow<String?>(null)
    private val originValue = MutableStateFlow<String?>(null)
    val serverUrl: StateFlow<String?> = serverUrlValue.asStateFlow()
    val origin: StateFlow<String?> = originValue.asStateFlow()
    val token = LockedToken(source, tokenLimit, scope)

    /** Address, token and origin, each catching up from the DataStore. */
    private val mirrors: List<() -> Unit> = listOf(
        {
            mirror<List<String?>, String>({ source.rawDetail(it, ADDRESS) }, ::setServerUrl) { r, report ->
                source.readPatiently({ source.openDetail(r, ADDRESS) }) { report(lowercaseScheme(it)) }
            }
        },
        { mirror<String?, String?>({ it[AUTH_TOKEN_ENC] }, token::fromDisk, token::readFromDisk) },
        {
            mirror<List<String?>, String?>({ source.rawDetail(it, ORIGIN) }, ::setOrigin) { r, report ->
                source.readPatiently({ source.openDetail(r, ORIGIN) }) { report(it.ifEmpty { null }) }
            }
        },
    )

    // Each mirror's first read and the cleanup at start: only after all may the first connection go.
    private val readStart = CountDownLatch(mirrors.size + 1)

    /** At cold start waits at most 5 s for the disk. */
    fun waitOnStart() {
        readStart.await(5, TimeUnit.SECONDS)
    }

    /** The cleanup at start is the last reader the first connection waits for. */
    fun cleanupDone() = readStart.countDown()

    suspend fun serverUrlNow(): String = serverUrlValue.value ?: source.serverUrl.first()

    /** Only under the [TokenLimit], like every write of the account. */
    fun setServerUrl(url: String) {
        serverUrlValue.value = url
    }

    fun setOrigin(origin: String?) {
        originValue.value = origin
    }

    /** Catches up from the DataStore: the cold start and writes that bypass the store (rekeying). */
    fun start() {
        mirrors.forEach { it() }
        token.startRestoring()
    }

    private fun <R, T> mirror(
        raw: (Preferences) -> R,
        set: (T) -> Unit,
        read: suspend (R, suspend (T) -> Unit) -> Unit,
    ) {
        scope.launch { tokenLimit.mirror(source.changes, source::readPrefs, raw, read, set, onRead = readStart::countDown) }
    }
}
