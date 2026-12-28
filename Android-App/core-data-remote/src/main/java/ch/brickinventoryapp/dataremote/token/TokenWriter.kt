package ch.brickinventoryapp.dataremote.token

import androidx.datastore.preferences.core.MutablePreferences
import ch.brickinventoryapp.dataremote.device.AlertPrefs
import ch.brickinventoryapp.dataremote.device.SessionEnd
import ch.brickinventoryapp.dataremote.token.TokenStore.Companion.AUTH_TOKEN
import ch.brickinventoryapp.dataremote.token.TokenStore.Companion.AUTH_TOKEN_ENC
import ch.brickinventoryapp.dataremote.token.TokenStore.Companion.NAME
import ch.brickinventoryapp.dataremote.token.TokenStore.Companion.ORIGIN
import ch.brickinventoryapp.dataremote.token.TokenStore.Companion.SIGNED_IN_AT
import ch.brickinventoryapp.dataremote.token.TokenStore.Companion.SIGNED_IN_SECRET
import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.network.util.NetworkPolicy

/**
 * Writes a new token: at sign-in and after a swap (data/TokenSwap), and drops it at sign-out. A swap saves only if token,
 * origin and generation are unchanged since it began, under the lock sign-in, sign-out and server
 * switch write under; otherwise the old account's token would land in the new session.
 */
internal class TokenWriter(
    private val disk: TokenDisk,
    private val mirrors: TokenMirrors,
    private val tokenLimit: TokenLimit,
    private val signIn: SignInExpiry,
    private val clock: Clock = Clock.System,
) : SessionEnd {
    /** A sign-in: bound to the current server, dated now. */
    suspend fun signedIn(token: String): Unit = tokenLimit.write {
        write(token, NetworkPolicy.origin(mirrors.serverUrlNow()), loggedInAt = clock.now())
    }

    /** Origin as in the guard: without binding none, then nothing swaps. */
    suspend fun status(): TokenStatus {
        val origin = mirrors.origin.value ?: disk.detailValue(disk.readPrefs(), ORIGIN)
        return TokenStatus(mirrors.token.now(), origin, tokenLimit.generation)
    }

    suspend fun replaceSwapped(before: TokenStatus, newValue: String, requestOrigin: String?): Boolean =
        tokenLimit.replaceIf(before, requestOrigin, ::status) {
            write(newValue, requestOrigin, loggedInAt = null, previousToken = before.token)
        }

    /**
     * Memory first: the caller fires the first requests right afterwards and the interceptor reads
     * the mirror synchronously. A swap carries the sign-in date of [previousToken] over.
     */
    private suspend fun write(token: String, origin: String?, loggedInAt: Long?, previousToken: String? = null) {
        // Encrypt first: if it fails (locked), memory and disk still stand at the old values.
        val secret = disk.encryptToken(token)
        val originSecret = origin?.let { disk.encryptDetail(ORIGIN, it) }
        val signedInAt = loggedInAt ?: previousToken?.let { old ->
            (signIn.read(disk.readPrefs(), old, clock.now()) as? LoginStatus.At)?.ms
        }
        // Not carried over (tampered): the old seal stays, does not match, and the next start signs out.
        val sealed = signedInAt?.let { signIn.seal(it, token) }
        mirrors.setOrigin(origin)
        mirrors.token.set(token)
        disk.edit {
            it[AUTH_TOKEN_ENC] = secret
            it.remove(AUTH_TOKEN)
            if (originSecret != null) it.set(ORIGIN, originSecret) else it.remove(ORIGIN)
            if (sealed != null) {
                it[SIGNED_IN_SECRET] = sealed
                it.remove(SIGNED_IN_AT)
            }
        }
    }

    override suspend fun clearSession(): Unit = tokenLimit.write<Unit> {
        mirrors.token.set("")
        mirrors.setOrigin(null)
        disk.edit {
            it.removeAccount()
            // The price alert's mark belongs to the account; the next one would otherwise get its state.
            it.remove(AlertPrefs.ALERT_MARK)
        }
    }
}

/** What belongs to the signed-in account; sign-out and a switch to another server both drop it. */
internal fun MutablePreferences.removeAccount() {
    // BOTH token keys: if the old one remained, the legacy stock would sign in again after sign-out.
    remove(AUTH_TOKEN)
    remove(AUTH_TOKEN_ENC)
    remove(ORIGIN)
    remove(NAME)
    remove(SIGNED_IN_AT)
    remove(SIGNED_IN_SECRET)
}
