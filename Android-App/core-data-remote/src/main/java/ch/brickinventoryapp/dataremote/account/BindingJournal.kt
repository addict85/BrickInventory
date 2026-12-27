package ch.brickinventoryapp.dataremote.account

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import ch.brickinventoryapp.dataapi.session.BindingState
import ch.brickinventoryapp.model.time.Clock
import dagger.hilt.android.qualifiers.ApplicationContext
import java.util.Base64
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The pending request-key binding on disk, so a retry after process death still knows when the sign-in was and which
 * chain went out. The chain is kept because a lost answer may have bound it: a new key would then be refused for good.
 * Certificates and a time only, nothing secret.
 */
@Singleton
internal class BindingJournal(private val prefs: Lazy<SharedPreferences>, private val now: () -> Long) {

    @Inject constructor(@ApplicationContext ctx: Context, clock: Clock) :
        this(lazy { ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE) }, clock::now)

    private val store by prefs

    /** The journal's clock, also for the age of a chain made at sign-in. */
    fun nowMillis(): Long = now()

    fun begin() = store.edit(commit = true) {
        clear()
        putLong(SINCE, now())
    }

    fun state(): BindingState {
        val since = store.getLong(SINCE, -1)
        val refused = store.getString(REFUSED, null)
        return when {
            since < 0 -> BindingState.NONE
            refused != null -> BindingState.entries.firstOrNull { it.name == refused } ?: BindingState.REFUSED_DEVICE
            store.getBoolean(GIVEN_UP, false) || now() - since > WINDOW_MS -> BindingState.FAILED
            else -> BindingState.PENDING
        }
    }

    fun chain(): List<ByteArray>? = store.getString(CHAIN, null)?.split(',')?.map { Base64.getDecoder().decode(it) }

    fun keepChain(chain: List<ByteArray>) = store.edit(commit = true) {
        putString(CHAIN, chain.joinToString(",") { Base64.getEncoder().encodeToString(it) })
    }

    fun dropChain() = store.edit(commit = true) { remove(CHAIN) }

    fun giveUp() = store.edit(commit = true) { putBoolean(GIVEN_UP, true) }

    /** The server refused for good: kept until the next sign-in, so the device page still says why. */
    fun refuse(state: BindingState) = store.edit(commit = true) { putString(REFUSED, state.name) }

    fun clear() = store.edit(commit = true) { clear() }

    companion object {
        const val FILE = "request_binding"
        private const val SINCE = "since"
        private const val CHAIN = "chain"
        private const val GIVEN_UP = "given_up"
        private const val REFUSED = "refused"

        /** KEY_DEADLINE_S in Web-App/src/devices/deviceChallenge.ts, counted from the sign-in. */
        val WINDOW_MS = TimeUnit.MINUTES.toMillis(10)
    }
}
