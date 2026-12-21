package ch.brickinventoryapp.dataremote.token

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import ch.brickinventoryapp.dataremote.device.DetailVault
import ch.brickinventoryapp.dataremote.device.DeviceTrust
import ch.brickinventoryapp.dataremote.device.PlaintextRemainder
import ch.brickinventoryapp.dataremote.token.TokenStore.Companion.ADDRESS
import ch.brickinventoryapp.dataremote.token.TokenStore.Companion.NAME
import ch.brickinventoryapp.dataremote.token.TokenStore.Companion.ORIGIN
import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.util.DeviceLock
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.security.TokenEncryption
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The account's token state, built once: disk, mirrors and the one [TokenLimit] all writes share. The parts that
 * answer for an interface on their own (areas, redemptions, writer) are bound from here in DataModule; TokenStore
 * keeps only what needs several of them.
 */
@Singleton
public class TokenParts @Inject constructor(
    dataStore: DataStore<Preferences>,
    vault: TokenEncryption,
    /** Address, name, origin and sign-in date under the details' key. */
    detailVault: DetailVault,
    /** Pins for the redemption job and the one-time cleanup tasks at start. */
    trust: DeviceTrust,
    /** The mirrors run as long as the app lives. */
    @ApplicationScope scope: CoroutineScope,
    /** Screen off with a secure lock: the token leaves the interceptor's mirror (LockedToken.wipe). */
    lockWipe: LockWipe,
    /** Locked, reading the token waits. */
    lock: DeviceLock,
) {
    /** Counts unlocks (LockWipe.restore after ACTION_USER_PRESENT). */
    private val unlocks = MutableStateFlow(0L)

    /**
     * readPatient's pause, cut short by an unlock: locked it retries only every 30 s otherwise. One per
     * read, counting from before its first attempt and after each pause: an unlock that falls between a
     * locked attempt and the pause would otherwise be missed, and the read would sleep the full 30 s.
     */
    private val pauseUntilUnlock: () -> suspend (Long) -> Unit = {
        var seen = unlocks.value
        val pause: suspend (Long) -> Unit = { ms ->
            withTimeoutOrNull(ms) { unlocks.first { it != seen } }
            seen = unlocks.value
        }
        pause
    }

    internal val details = TokenDetails(dataStore, detailVault, pauseUntilUnlock, lock)
    internal val legacy = LegacyTokenTakeover(dataStore, vault)
    internal val disk = TokenDisk(dataStore, vault, details, pauseUntilUnlock, lock)

    /** Lock and generation for all writes of the token (data/TokenSwap). */
    internal val tokenLimit = TokenLimit()
    internal val signIn = SignInExpiry(detailVault, dataStore, tokenLimit)
    internal val mirrors = TokenMirrors(disk, tokenLimit, scope)
    internal val writer = TokenWriter(disk, mirrors, tokenLimit, signIn)
    internal val redemptions = StoredRedemption(disk, mirrors, trust)
    internal val username: Flow<String> = details.flow(NAME)

    /** The scope of the response cache (account and token) from the same mirrors; rule in [AccountAreas]. */
    internal val areas = AccountAreas(mirrors::serverUrlNow, mirrors.token::now, mirrors.serverUrl, mirrors.token.state, username)

    init {
        mirrors.start()
        lockWipe.register(mirrors.token::wipe) {
            unlocks.value++
            mirrors.token.restore()
        }
        scope.launch {
            try {
                trust.prepare()
                catchUnlessCancelled { legacy.bindOrigin(details, ADDRESS, ORIGIN) { mirrors.setOrigin(it) } }
                catchUnlessCancelled { disk.edit { details.adoptDetails(it, listOf(ADDRESS, NAME, ORIGIN)) } }
                // Cleaning up is secondary: if it fails, the app starts anyway.
                catchUnlessCancelled { disk.edit { PlaintextRemainder.remove(it) } }
            } finally {
                mirrors.cleanupDone()
            }
        }
    }
}
