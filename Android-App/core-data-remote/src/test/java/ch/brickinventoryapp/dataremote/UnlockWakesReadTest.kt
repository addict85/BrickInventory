package ch.brickinventoryapp.dataremote

import android.content.Context
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.dataremote.testing.TestDevice
import ch.brickinventoryapp.dataremote.testing.testTokenStore
import ch.brickinventoryapp.dataremote.testing.testTrustCipher
import ch.brickinventoryapp.model.util.DeviceLock
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.security.TokenEncryption
import ch.brickinventoryapp.security.VaultFinding
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger

/**
 * A process started while the device is locked (widget, worker) reports "" after the start-up
 * attempts; the next attempt would come only after VAULT_FOLLOW_UP_MS (30 s). The unlock must
 * wake that retry at once, otherwise the sign-in screen stays up to 30 s after unlocking.
 *
 * Counter-check (Robolectric, local, Nov 26, 2026):
 *   the unlock does not wake the pause (`wait = pauseUntilUnlock` → `{ delay(it) }` in authToken and
 *   in the token mirror) → red „the unlock wakes the token read instead of waiting 30 s“ (still [""] after 5 s);
 *   patch unlock-does-not-wake-token-read
 *
 * Counter-check (Robolectric, local, Dec 15, 2026):
 *   the pause counts unlocks from its own start again (`seen = unlocks.value` inside the pause in
 *   TokenParts) → red „an unlock between a locked attempt and the pause …“: the last read to see the
 *   vault locked misses the unlock and sleeps 30 s (the tag build of android-v2026.12.15.2 failed so)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class UnlockWakesReadTest {

    private class LockableVault : TokenEncryption {
        @Volatile var locked = false
        val opens = AtomicInteger()

        /** Runs inside the next attempts that still find the vault locked: the unlock lands right after. */
        @Volatile var duringLockedAttempt: (() -> Unit)? = null
        val armed = AtomicInteger()

        override fun encrypt(plaintext: String) = "ENC($plaintext)"
        override fun decrypt(saved: String) = saved.removePrefix("ENC(").removeSuffix(")")
        override fun open(saved: String): VaultFinding {
            opens.incrementAndGet()
            if (armed.getAndUpdate { maxOf(it - 1, 0) } > 0) {
                duringLockedAttempt?.invoke()
                return VaultFinding.LockedState
            }
            return if (locked) VaultFinding.LockedState else VaultFinding.Readable(decrypt(saved))
        }
    }

    private val ctx = ApplicationProvider.getApplicationContext<Context>()
    private val scopes = mutableListOf<CoroutineScope>()
    private val store = PreferenceDataStoreFactory.create { File(ctx.filesDir, "wake-${System.nanoTime()}.preferences_pb") }
    private val vault = LockableVault()

    @After
    fun tearDown() = scopes.forEach { it.cancel() }

    private fun scope() = CoroutineScope(SupervisorJob() + Dispatchers.IO).also { scopes += it }

    private fun start(wipe: LockWipe) =
        testTokenStore(store, vault, TestDevice(ctx, store, testTrustCipher()), scope(), wipe, lock = DeviceLock { vault.locked })

    @Test
    fun `the unlock wakes the token read of a process started while locked`() {
        start(LockWipe()).also {
            runBlocking {
                it.saveServerUrl("https://brick.example")
                it.saveAuthToken("tok-a")
            }
        }

        // The new process starts while the device is locked.
        vault.locked = true
        val wipe = LockWipe()
        val p = start(wipe)
        val seen = CopyOnWriteArrayList<String>()
        scope().launch { p.authToken.collect { seen += it } }
        runBlocking { withTimeout(10_000) { while (seen.isEmpty()) delay(20) } }
        assertEquals("locked at start: the sign-in screen first", listOf(""), seen.toList())

        // Unlocked: ACTION_USER_PRESENT → LockWipe.restore().
        vault.locked = false
        wipe.restore()
        runBlocking {
            withTimeoutOrNull(5_000) { while (seen.lastOrNull() != "tok-a" || p.authTokenState.value != "tok-a") delay(20) }
        }
        assertEquals("the unlock wakes the token read instead of waiting 30 s", listOf("", "tok-a"), seen.toList())
        assertEquals("the unlock wakes the token mirror too", "tok-a", p.authTokenState.value)
    }

    @Test
    fun `an unlock between a locked attempt and the pause still wakes every read`() {
        val writer = scope()
        testTokenStore(store, vault, TestDevice(ctx, store, testTrustCipher()), writer, LockWipe(), lock = DeviceLock { vault.locked })
            .also {
                runBlocking {
                    it.saveServerUrl("https://brick.example")
                    it.saveAuthToken("tok-a")
                }
            }
        writer.cancel()

        vault.locked = true
        val wipe = LockWipe()
        val p = start(wipe)
        val seen = CopyOnWriteArrayList<String>()
        scope().launch { p.authToken.collect { seen += it } }
        // Both reads (the flow and the interceptor's mirror) past their short attempts, in the 30 s pause.
        runBlocking {
            withTimeout(20_000) {
                while (seen.isEmpty()) delay(20)
                var last = -1
                while (vault.opens.get() != last) {
                    last = vault.opens.get()
                    delay(2_600)
                }
            }
        }

        // An unlock that wakes both reads; each attempt still finds the keystore locked, and the real
        // unlock arrives right then, after the attempt and before its pause.
        vault.duringLockedAttempt = {
            vault.locked = false
            wipe.restore()
        }
        vault.armed.set(2)
        wipe.restore()
        runBlocking {
            withTimeoutOrNull(5_000) { while (seen.lastOrNull() != "tok-a" || p.authTokenState.value != "tok-a") delay(20) }
        }
        assertEquals("an unlock between a locked attempt and the pause wakes the token read", "tok-a", seen.lastOrNull())
        assertEquals("an unlock between a locked attempt and the pause wakes the token mirror", "tok-a", p.authTokenState.value)
    }
}
