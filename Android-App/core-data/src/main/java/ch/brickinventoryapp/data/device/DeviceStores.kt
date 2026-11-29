package ch.brickinventoryapp.data.device

import ch.brickinventoryapp.data.token.TokenStatus
import ch.brickinventoryapp.security.TrustStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow

/**
 * The most recently fetched numbers of the home screen widget, encrypted in the
 * device store; only the widget knows what stands in the text (JSON). Synchronous because
 * Glance reads without the widget's coroutine.
 */
interface WidgetStatusStore {
    fun widgetStatus(): String?
    fun setWidgetStatus(text: String)
    fun emptyWidgetStatus()
}

/** What the server clients additionally need: after switching the user CAs a new TLS context applies. */
internal interface NetworkTrust : TrustStore {
    fun onUserCaSwitch(listener: () -> Unit)
}

/** Sign-out on the device: token, origin and username gone, under the lock of the token writes. */
internal interface SessionEnd {
    suspend fun clearSession()
}

/**
 * What the network path needs synchronously from the token: in-memory mirror, generation and the
 * server switch. An interface of its own so that di/ServerClient depends only on it.
 */
internal interface TokenMirror {
    val serverUrlState: StateFlow<String?>
    val authTokenState: StateFlow<String?>
    val tokenOriginState: StateFlow<String?>
    /** During a QR pairing with another server its address, otherwise null (the login store's pairing target). */
    val pairingTargetState: StateFlow<String?>
    fun tokenGeneration(): Long
    fun waitOnStart()
    fun onServerSwitch(listener: () -> Unit)
    suspend fun tokenStatus(): TokenStatus
    suspend fun replaceSwappedToken(before: TokenStatus, newValue: String, requestOrigin: String?): Boolean

    /** After the device lock wiped the token from memory: read it again (TokenStore, LockWipe). */
    fun restoreAfterLock() = Unit
}

/** Once at start: remove a plaintext token of older versions, rekey an old ciphertext. */
fun interface TokenAdoption {
    suspend fun adoptOldToken(): Boolean

    /** After unlocking: only the rekeying, without the other cleanup tasks of the start. */
    suspend fun levelTokenHigh() = Unit
}

/** What the price alert worker reads and writes: switch and mark of the last fetch. */
interface AlarmStore {
    val alarmMessagesEnabled: Flow<Boolean>
    val alarmBrand: Flow<String?>
    suspend fun setAlarmBrand(brand: String)
}

/** For the invalidation worker: a server at which the deferred sign-out finally failed. */
internal fun interface RedemptionLog {
    fun rememberFailedRedemption(server: String)
}

/** The language for Application.onCreate below Android 13, synchronously from the mirror. */
interface LanguageStore {
    fun rememberedLanguage(): String?
    suspend fun followUpLanguage(): String
}
