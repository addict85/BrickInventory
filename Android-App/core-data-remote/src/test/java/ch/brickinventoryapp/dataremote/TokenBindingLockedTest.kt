package ch.brickinventoryapp.dataremote

import android.content.Context
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.edit
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.dataremote.redemption.RedemptionJob
import ch.brickinventoryapp.dataremote.redemption.RedemptionPlanner
import ch.brickinventoryapp.dataremote.testing.TestDevice
import ch.brickinventoryapp.dataremote.testing.store
import ch.brickinventoryapp.dataremote.testing.testTokenParts
import ch.brickinventoryapp.dataremote.testing.testTrustCipher
import ch.brickinventoryapp.dataremote.token.TokenParts
import ch.brickinventoryapp.dataremote.token.TokenStore
import ch.brickinventoryapp.network.util.NetworkPolicy
import ch.brickinventoryapp.security.TokenEncryption
import ch.brickinventoryapp.security.VaultFinding
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.util.Collections
import java.util.concurrent.atomic.AtomicInteger
import javax.inject.Provider

/**
 * A token goes only to the server that issued it — even if the keystore is locked during
 * the server switch and memory therefore reports „no token“.
 * Real TokenStore on Robolectric, a restart is a new instance.
 *
 * Counter-checks (Robolectric, each measured red once):
 *   A                        saveServerUrl decides via tokenNow() again →
 *                                red “a locked keystore …” (the token of A is still there)
 *   discarded-token-forgotten  no job for the discarded token → red, the same test
 *                                („A wird nachgeholt abgemeldet“)
 *   legacy-data-unbound        bindLegacyStock() not called → red “a token
 *                                of older versions …”
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class TokenBindingLockedTest {

    private val ctx = ApplicationProvider.getApplicationContext<Context>()
    private val scopes = mutableListOf<CoroutineScope>()
    private val scheduled = Collections.synchronizedList(mutableListOf<RedemptionJob>())

    /** The first [lock] openings answer „locked“, afterwards the keystore is back. */
    private class Vault(lock: Int) : TokenEncryption {
        private val rest = AtomicInteger(lock)
        override fun encrypt(plaintext: String) = "ENC:$plaintext"
        override fun decrypt(saved: String) = saved.removePrefix("ENC:")
        override fun open(saved: String): VaultFinding =
            if (rest.getAndDecrement() > 0) VaultFinding.LockedState else VaultFinding.Readable(decrypt(saved))
    }

    /** One file per test; DataStore allows only one instance per file in the process. */
    private val store = PreferenceDataStoreFactory.create { File(ctx.filesDir, "bindung-${System.nanoTime()}.preferences_pb") }

    /** A process start: new instance, own scope, the same disk. */
    private fun start(vault: TokenEncryption): TokenStore = startParts(vault).store(planner).also { it.waitOnStart() }

    private val planner = Provider { RedemptionPlanner { job -> scheduled += job } }

    private fun startParts(vault: TokenEncryption): TokenParts {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO).also { scopes += it }
        return testTokenParts(store, vault, TestDevice(ctx, store, testTrustCipher()), scope)
    }

    private fun end() = scopes.forEach { it.cancel() }.also { scopes.clear() }

    private fun stored() = runBlocking { store.data.first() }

    @After
    fun tearDown() = end()

    @Test
    fun `a locked keystore during a server switch leaves no token from A behind`() {
        val a = "https://a.example"
        val b = "https://b.example"
        val first = start(Vault(0))
        runBlocking {
            first.saveServerUrl(a)
            first.saveAuthToken("tA")
        }
        assertFalse("The origin is not in plaintext", TokenStore.TOKEN_ORIGIN in stored().asMap())
        assertTrue(TokenStore.TOKEN_ORIGIN_SECRET in stored().asMap())
        assertEquals(NetworkPolicy.origin(a), runBlocking { first.tokenStatus().origin })
        end()

        // Restart: the first five openings (startup) are locked, memory reports "".
        val lockedParts = startParts(Vault(5))
        val locked = lockedParts.store(planner).also { it.waitOnStart() }
        runBlocking {
            assertEquals("The startup reports the sign-in mask", "", locked.tokenNow())
            locked.saveServerUrl(b)
        }
        val p = stored()
        assertFalse("A's token is still there after the switch", TokenStore.AUTH_TOKEN_ENC in p.asMap())
        assertFalse(TokenStore.AUTH_TOKEN in p.asMap())
        assertFalse(TokenStore.TOKEN_ORIGIN in p.asMap() || TokenStore.TOKEN_ORIGIN_SECRET in p.asMap())
        val job = runBlocking { lockedParts.redemptions.redemptionJob() }
        assertTrue("A job for B would carry A's token there: $job", job == null || job.serverUrl == a)
        assertEquals(
            "A is signed out later, with A's token",
            listOf(a to "ENC:tA"),
            scheduled.map { it.serverUrl to it.tokenSecret }
        )
        assertEquals(NetworkPolicy.origin(a), scheduled.single().origin)
        end()

        // The keystore is back: no token of A comes back from disk.
        val open = start(Vault(0))
        assertEquals("", runBlocking { open.tokenNow() })
        assertEquals(b, runBlocking { open.serverUrlNow() })
    }

    @Test
    fun `a token of older versions is bound to the registered server at start`() {
        runBlocking {
            store.edit {
                it[TokenStore.SERVER_URL] = "https://alt.example/brick"
                it[TokenStore.AUTH_TOKEN_ENC] = "ENC:alt"
            }
        }
        val prefs = start(Vault(0))
        val expected = NetworkPolicy.origin("https://alt.example/brick")
        assertTrue("Bound, and encrypted", TokenStore.TOKEN_ORIGIN_SECRET in stored().asMap())
        assertFalse(TokenStore.TOKEN_ORIGIN in stored().asMap())
        assertEquals(expected, prefs.tokenOriginState.value)
        assertEquals("alt", runBlocking { prefs.tokenNow() })
    }
}
