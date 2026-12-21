package ch.brickinventoryapp.datashare

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.dataapi.session.Credentials
import ch.brickinventoryapp.dataremote.testing.ShareTls.CADDY_ROOT
import ch.brickinventoryapp.dataremote.testing.ShareTls.trusting
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.security.GuestKeys
import ch.brickinventoryapp.security.TokenEncryption
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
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
import java.util.Base64
import javax.inject.Provider

/**
 * Which share servers the code step may talk to without naming them as foreign: the account's own server, and a
 * host the guest said yes to — remembered under the guest vault, never in plaintext, across a restart.
 *
 * Counter-checks (17.12.2026, not yet run):
 *   A  hostKnown() without the own server → red "the account's own server is no foreign one"
 *   B  trustHost() writing the plain JSON instead of vault.encrypt → red "a yes is remembered … never in plaintext"
 *   C  trustedHosts() reading only memory (no preferences) → red there too (the new store forgot it)
 *   D  linkHost() keeping the default port → red "the account's own server …" (nas.example:443 ≠ nas.example)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ForeignHostsTest {

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val lockWipe = LockWipe()
    private val vault = object : TokenEncryption {
        override fun encrypt(plaintext: String) = "v1:" + Base64.getEncoder().encodeToString(plaintext.reversed().toByteArray())
        override fun decrypt(saved: String) = String(Base64.getDecoder().decode(saved.removePrefix("v1:"))).reversed()
    }

    private fun repository(own: String) = ShareRepositoryImpl(
        GuestShareStore(ctx, vault, BrickJson, lockWipe),
        ShareClients({ trusting(CADDY_ROOT) }, BrickJson),
        Dispatchers.IO,
        scope,
        lockWipe,
        GuestKeys.NONE,
        credentials = Provider {
            object : Credentials {
                override suspend fun serverUrlNow() = own
                override suspend fun tokenNow() = ""
            }
        },
    )

    @After
    fun tearDown() = scope.cancel()

    @Test
    fun `the account's own server is no foreign one, any other is`() = runBlocking {
        val repo = repository("https://NAS.example/")
        assertTrue(repo.hostKnown("nas.example"))
        assertFalse(repo.hostKnown("nas.example:8443"))
        assertFalse(repo.hostKnown("fremd.example"))
        assertTrue(repository("https://nas.example:8443").hostKnown("nas.example:8443"))
        assertTrue(repository("https://[fd00::1]:3000").hostKnown("[fd00::1]:3000"))
        assertFalse("without a sign-in nothing is own", repository("").hostKnown(""))
    }

    @Test
    fun `a yes is remembered across a restart, never in plaintext`() = runBlocking {
        repository("").trustHost("Fremd.example:8443")
        val prefs = File(ctx.applicationInfo.dataDir, "shared_prefs").listFiles().orEmpty().joinToString("\n") { it.readText() }
        assertFalse("the host in plaintext", prefs.contains("fremd.example"))
        val restarted = repository("")
        assertTrue(restarted.hostKnown("fremd.example:8443"))
        assertFalse(restarted.hostKnown("fremd.example"))
        assertEquals("only that one host", false, restarted.hostKnown("other.example:8443"))
    }
}
