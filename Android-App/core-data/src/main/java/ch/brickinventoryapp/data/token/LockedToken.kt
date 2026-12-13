package ch.brickinventoryapp.data.token

import ch.brickinventoryapp.data.token.TokenStore.Companion.AUTH_TOKEN_ENC
import ch.brickinventoryapp.data.token.TokenStore.Companion.TOKEN_WIPED
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.security.VaultFinding
import ch.brickinventoryapp.security.readPatient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.consumeEach
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/**
 * The interceptor's token mirror across the device lock. Screen off puts [TOKEN_WIPED] in place
 * of the token, so no request goes out with it while locked; only an unlock ([restore]) reads it
 * back. A locked keystore reads as "not yet", never as "signed out".
 */
internal class LockedToken(
    private val source: TokenDisk,
    private val tokenLimit: TokenLimit,
    private val scope: CoroutineScope,
) {
    private val value = MutableStateFlow<String?>(null)
    val state: StateFlow<String?> = value.asStateFlow()

    // One restore at a time, but a request arriving during a run is kept for one more pass: a run
    // that has just seen the keystore locked ends without writing, and dropping the unlock that
    // came meanwhile would leave the placeholder in the mirror until some later request.
    private val restoreRequests = Channel<Unit>(Channel.CONFLATED)

    /** The token as it applies now; the disk only while memory has none (cold start, locked). */
    suspend fun now(): String = value.value?.takeUnless { it == TOKEN_WIPED } ?: source.token.first()

    /** A write of the account (sign-in, swap, sign-out), under the [TokenLimit]. */
    fun set(token: String) {
        value.value = token
    }

    // null = a still-locked keystore: "not yet", not "signed out". Over the placeholder or a token
    // it would send every request while locked without one. Missing ciphertext still clears it.
    suspend fun readFromDisk(secret: String?, report: suspend (String?) -> Unit) {
        if (secret == null) return report("")
        var last: VaultFinding? = null
        readPatient(
            { source.vault.open(secret).also { last = it } },
            null,
            report = { report(it.takeUnless { last == VaultFinding.LockedState }) },
            source.pause,
            source.lock
        )
    }

    // Locked, a token read late (right after sign-in, or rekeyed) stays out of memory: only the
    // unlock brings it back. Signed out still clears the placeholder.
    fun fromDisk(read: String?) {
        val now = value.value
        value.value = when {
            now == TOKEN_WIPED && !read.isNullOrEmpty() -> TOKEN_WIPED
            else -> read ?: now.takeUnless { it.isNullOrEmpty() } ?: ""
        }
    }

    /** Screen off with a secure lock: the interceptor gets a placeholder until unlocking. */
    fun wipe() {
        scope.launch {
            tokenLimit.write<Unit>(newSession = { false }) {
                if (!value.value.isNullOrBlank()) value.value = TOKEN_WIPED
            }
        }
    }

    /** Reads the token from disk again; locked, readToken waits for unlocking. */
    fun restore() {
        if (value.value == TOKEN_WIPED) restoreRequests.trySend(Unit)
    }

    fun startRestoring() {
        scope.launch { restoreRequests.consumeEach { catchUnlessCancelled { restoreOnce() } } }
    }

    // readToken reports "" after a few seconds of a still-locked keystore. Taken as the token, the
    // mirror would stay empty for the rest of the process (every request 401), because the unlock
    // only restores a placeholder. So keep it; the unlock or the next request reads again.
    private suspend fun restoreOnce() {
        if (value.value != TOKEN_WIPED) return
        val token = source.token.first().ifEmpty {
            when (val f = source.dataStore.data.first()[AUTH_TOKEN_ENC]?.let(source.vault::open)) {
                is VaultFinding.Readable -> f.plaintext
                VaultFinding.LockedState -> return
                VaultFinding.Gone, null -> ""
            }
        }
        tokenLimit.write<Unit>(newSession = { false }) {
            if (value.value == TOKEN_WIPED) value.value = token
        }
    }
}
