package ch.brickinventoryapp.dataremote

import android.app.Application
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.dataremote.testing.TestDevice
import ch.brickinventoryapp.dataremote.testing.testTokenStore
import ch.brickinventoryapp.dataremote.testing.testTrustCipher
import ch.brickinventoryapp.security.TokenEncryption
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.util.concurrent.atomic.AtomicInteger

/**
 * The guard sees new token and new address BEFORE the first request goes out:
 * the TokenStore sets the memory value before the disk write, and a new
 * process gets both refilled from the DataStore. Executed with a DataStore
 * that halts every write until the test releases it.
 *
 * Counter-checks (Robolectric, each measured red once):
 *   A                     TokenWriter.write() sets the memory value only after disk.edit → red “token and address …”
 *   address-after-typing  _serverUrlState set only after dataStore.edit → red, the same test
 *   token-without-lag          the mirror for _authTokenState removed → red “a new process …”
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class TokenStoredValueTest {

    private val ctx = ApplicationProvider.getApplicationContext<Application>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val file = File(ctx.filesDir, "token-${System.nanoTime()}.preferences_pb")
    private val real = PreferenceDataStoreFactory.create(scope = scope) { file }
    private val device = TestDevice(
        ctx,
        PreferenceDataStoreFactory.create { File(ctx.filesDir, "geraet-${System.nanoTime()}.preferences_pb") },
        testTrustCipher()
    )

    /** Robolectric has no AndroidKeyStore; wrapping here is only for show. */
    private object PlainVault : TokenEncryption {
        override fun encrypt(plaintext: String) = plaintext
        override fun decrypt(saved: String) = saved
    }

    /** Halts every write as long as [gate] is set; [waiting] counts the halted ones. */
    private class Hesitant(private val real: DataStore<Preferences>) : DataStore<Preferences> {
        @Volatile var gate: CompletableDeferred<Unit>? = null
        val waiting = AtomicInteger()
        override val data: Flow<Preferences> = real.data
        override suspend fun updateData(transform: suspend (t: Preferences) -> Preferences): Preferences {
            gate?.let {
                waiting.incrementAndGet()
                it.await()
            }
            return real.updateData(transform)
        }
    }

    @After
    fun tearDown() { scope.cancel() }

    /** Starts [write], halts it at the disk and returns the memory value at that moment. */
    private fun duringTheSpelling(store: Hesitant, write: suspend () -> Unit, read: () -> String?): String? = runBlocking {
        val gate = CompletableDeferred<Unit>()
        store.gate = gate
        val before = store.waiting.get()
        val writing = scope.launch { write() }
        withTimeout(5_000) { while (store.waiting.get() == before) delay(5) }
        val seen = read()
        store.gate = null
        gate.complete(Unit)
        writing.join()
        seen
    }

    @Test
    fun `token and address apply already while writing to disk`() {
        val store = Hesitant(real)
        val tokenStore = testTokenStore(store, PlainVault, device, scope).also { it.waitOnStart() }
        val address = "https://brick.example"
        assertEquals(
            "The address only follows the disk",
            address,
            duringTheSpelling(store, { tokenStore.saveServerUrl(address) }) { tokenStore.serverUrlState.value }
        )
        assertEquals(
            "The token only follows the disk",
            "token-brickfan",
            duringTheSpelling(store, { tokenStore.saveAuthToken("token-brickfan") }) { tokenStore.authTokenState.value }
        )
    }

    @Test
    fun `a new process gets token and address from the DataStore`() = runBlocking {
        val first = testTokenStore(real, PlainVault, device, scope).also { it.waitOnStart() }
        first.saveServerUrl("https://brick.example")
        first.saveAuthToken("token-brickfan")

        val newValue = testTokenStore(real, PlainVault, device, scope).also { it.waitOnStart() }
        assertEquals("https://brick.example", newValue.serverUrlState.value)
        assertEquals("token-brickfan", newValue.authTokenState.value)
    }
}
