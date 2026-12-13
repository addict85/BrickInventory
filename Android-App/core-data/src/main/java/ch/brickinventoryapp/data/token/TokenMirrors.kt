package ch.brickinventoryapp.data.token

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import ch.brickinventoryapp.data.token.TokenStore.Companion.ADDRESS
import ch.brickinventoryapp.data.token.TokenStore.Companion.AUTH_TOKEN
import ch.brickinventoryapp.data.token.TokenStore.Companion.AUTH_TOKEN_ENC
import ch.brickinventoryapp.data.token.TokenStore.Companion.ORIGIN
import ch.brickinventoryapp.model.util.DeviceLock
import ch.brickinventoryapp.security.TokenEncryption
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
    val dataStore: DataStore<Preferences>,
    val vault: TokenEncryption,
    val details: TokenDetails,
    val pause: suspend (Long) -> Unit,
    val lock: DeviceLock,
) {
    /** Only from the encrypted value; [AUTH_TOKEN] never applies. Reports "" while the keystore stays locked. */
    @OptIn(ExperimentalCoroutinesApi::class)
    val token: Flow<String> = dataStore.data.map { prefs -> prefs[AUTH_TOKEN_ENC] }
        .distinctUntilChanged()
        .transformLatest { secret -> readToken(vault, secret, null, report = { emit(it) }, wait = pause, lock = lock) }

    val serverUrl: Flow<String> = details.flow(ADDRESS).map(::lowercaseScheme)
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

    // Three mirrors and the cleanup at start: only after all four may the first connection go.
    private val readStart = CountDownLatch(4)

    /** At cold start waits at most 5 s for the disk. */
    fun waitOnStart() {
        readStart.await(5, TimeUnit.SECONDS)
    }

    /** The cleanup at start is the fourth reader the first connection waits for. */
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
        val details = source.details
        val pause = source.pause
        val lock = source.lock
        mirror<List<String?>, String>({ details.raw(it, ADDRESS) }, ::setServerUrl) { r, report ->
            readPatient({ details.open(r, ADDRESS) }, null, report = { report(lowercaseScheme(it)) }, pause, lock)
        }
        mirror<String?, String?>({ it[AUTH_TOKEN_ENC] }, token::fromDisk, token::readFromDisk)
        mirror<List<String?>, String?>({ details.raw(it, ORIGIN) }, ::setOrigin) { r, report ->
            readPatient({ details.open(r, ORIGIN) }, null, report = { report(it.ifEmpty { null }) }, pause, lock)
        }
        token.startRestoring()
    }

    private fun <R, T> mirror(
        raw: (Preferences) -> R,
        set: (T) -> Unit,
        read: suspend (R, suspend (T) -> Unit) -> Unit,
    ) = scope.launch {
        val store = source.dataStore
        tokenLimit.mirror(store.data, { store.data.first() }, raw, read, set, onRead = readStart::countDown)
    }
}
