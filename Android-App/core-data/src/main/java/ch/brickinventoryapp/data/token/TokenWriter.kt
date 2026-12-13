package ch.brickinventoryapp.data.token

import androidx.datastore.preferences.core.edit
import ch.brickinventoryapp.data.token.TokenStore.Companion.AUTH_TOKEN
import ch.brickinventoryapp.data.token.TokenStore.Companion.AUTH_TOKEN_ENC
import ch.brickinventoryapp.data.token.TokenStore.Companion.ORIGIN
import ch.brickinventoryapp.data.token.TokenStore.Companion.SIGNED_IN_AT
import ch.brickinventoryapp.data.token.TokenStore.Companion.SIGNED_IN_SECRET
import ch.brickinventoryapp.network.util.NetworkPolicy
import kotlinx.coroutines.flow.first

/**
 * Writes a new token: at sign-in and after a swap (data/TokenSwap). A swap saves only if token,
 * origin and generation are unchanged since it began, under the lock sign-in, sign-out and server
 * switch write under; otherwise the old account's token would land in the new session.
 */
internal class TokenWriter(
    private val disk: TokenDisk,
    private val mirrors: TokenMirrors,
    private val tokenLimit: TokenLimit,
    private val signIn: SignInExpiry,
) {
    /** A sign-in: bound to the current server, dated now. */
    suspend fun signedIn(token: String): Unit = tokenLimit.write {
        write(token, NetworkPolicy.origin(mirrors.serverUrlNow()), loggedInAt = System.currentTimeMillis())
    }

    /** Origin as in the guard: without binding none, then nothing swaps. */
    suspend fun status(): TokenStatus {
        val origin = mirrors.origin.value ?: disk.details.value(disk.dataStore.data.first(), ORIGIN)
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
        val dataStore = disk.dataStore
        // Encrypt first: if it fails (locked), memory and disk still stand at the old values.
        val secret = disk.vault.encrypt(token)
        val originSecret = origin?.let { disk.details.encrypt(ORIGIN, it) }
        val datum = loggedInAt ?: previousToken?.let { old ->
            (signIn.read(dataStore.data.first(), old, System.currentTimeMillis()) as? LoginStatus.At)?.ms
        }
        // Not carried over (tampered): the old seal stays, does not match, and the next start signs out.
        val sealed = datum?.let { signIn.seal(it, token) }
        mirrors.setOrigin(origin)
        mirrors.token.set(token)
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
}
