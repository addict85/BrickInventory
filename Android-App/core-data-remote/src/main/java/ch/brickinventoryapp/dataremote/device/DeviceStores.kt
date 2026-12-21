package ch.brickinventoryapp.dataremote.device

import ch.brickinventoryapp.dataremote.token.TokenStatus
import ch.brickinventoryapp.security.TrustStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow

/** What the server clients additionally need: after switching the user CAs a new TLS context applies. */
public interface NetworkTrust : TrustStore {
    public fun onUserCaSwitch(listener: () -> Unit)
}

/** Sign-out on the device: token, origin and username gone, under the lock of the token writes. */
public interface SessionEnd {
    public suspend fun clearSession()
}

/**
 * What the network path needs synchronously from the token: in-memory mirror, generation and the
 * server switch. An interface of its own so that client/ServerClient depends only on it.
 */
public interface TokenMirror {
    public val serverUrlState: StateFlow<String?>
    public val authTokenState: StateFlow<String?>
    public val tokenOriginState: StateFlow<String?>

    /** During a QR pairing with another server its address, otherwise null (the login store's pairing target). */
    public val pairingTargetState: StateFlow<String?>
    public fun tokenGeneration(): Long
    public fun waitOnStart()
    public fun onServerSwitch(listener: () -> Unit)
    public suspend fun tokenStatus(): TokenStatus
    public suspend fun replaceSwappedToken(before: TokenStatus, newValue: String, requestOrigin: String?): Boolean

    /** After the device lock wiped the token from memory: read it again (TokenStore, LockWipe). */
    public fun restoreAfterLock(): Unit = Unit
}

/** Once at start: remove a plaintext token of older versions, rekey an old ciphertext. */
public fun interface TokenAdoption {
    public suspend fun adoptOldToken(): Boolean

    /** After unlocking: only the rekeying, without the other cleanup tasks of the start. */
    public suspend fun levelTokenHigh(): Unit = Unit
}

/** What the price alert worker reads and writes: switch and mark of the last fetch. */
public interface AlarmStore {
    public val alarmMessagesEnabled: Flow<Boolean>
    public val alarmBrand: Flow<String?>
    public suspend fun setAlarmBrand(brand: String)
}

/** For the invalidation worker: a server at which the deferred sign-out finally failed. */
internal fun interface RedemptionLog {
    fun rememberFailedRedemption(server: String)
}

/** The language for Application.onCreate below Android 13, synchronously from the mirror. */
public interface LanguageStore {
    public fun rememberedLanguage(): String?
    public suspend fun followUpLanguage(): String
}
