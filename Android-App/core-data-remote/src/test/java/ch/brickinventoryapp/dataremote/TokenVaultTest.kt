package ch.brickinventoryapp.dataremote

import android.content.Context
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.dataremote.testing.TestDevice
import ch.brickinventoryapp.dataremote.testing.store
import ch.brickinventoryapp.dataremote.testing.testTokenParts
import ch.brickinventoryapp.dataremote.testing.testTrustCipher
import ch.brickinventoryapp.dataremote.token.TokenParts
import ch.brickinventoryapp.dataremote.token.TokenStore
import ch.brickinventoryapp.security.TokenEncryption
import ch.brickinventoryapp.security.TrustCipher
import ch.brickinventoryapp.security.UnlockVault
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
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.io.IOException

/**
 * The token lies only encrypted, a plaintext of older versions never counts and is
 * removed, address and name lie encrypted, and sign-out clears away both entries
 * — executed on the real TokenStore; a restart is a new instance on
 * the same disk.
 *
 * Counter-checks (Robolectric, each measured red once):
 *   plaintext-stays-after-save  saveAuthToken() without remove(AUTH_TOKEN) → red
 *                                   “saving stores only encrypted now”
 *   logout-leaves-ciphertext      clearSession() without remove(AUTH_TOKEN_ENC) → red
 *                                   “sign-out removes both entries”
 *   legacy-data-not-rekeyed  adoptOldToken() without re-encrypting (prefs) → red
 *                                   “a token under the old key goes under the strict one at start”
 *   plaintext-token-counts-again      the mirror reads AUTH_TOKEN as token again → red
 *                                   “a plaintext token of older versions never counts …”
 *   details-in-plaintext             set() additionally writes the plaintext → red
 *                                   “address and name lie only encrypted …”
 *   details-without-adoption         adoptDetails() leaves the plaintext standing → red, the same test
 *   details-under-pin-key    encryptDetail() takes the pins' key again →
 *                                   red “address and name of earlier versions go under the
 *                                   unlock key”
 *   details-locked-deleted      adoptDetails() removes the earlier form even without a new one →
 *                                   red “locked the earlier form stays …”
 *   upgrade-only-at-start      upgradeToken() without effect → red “after unlocking
 *                                   a token …”
 *   token-old-alias-stays        upgradeToken() without forgetLegacyStock → red, the same test
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class TokenVaultTest {

    /** Reversible, but recognizably different from the plaintext; [broken]: key gone. */
    private class Fake(val broken: Boolean = false) : TokenEncryption {
        /** How often the key itself was deleted. */
        var forget = 0
        override fun forgetNow() { forget++ }
        override fun encrypt(plaintext: String) = "ENC(" + plaintext.reversed() + ")"
        override fun decrypt(saved: String): String? =
            if (broken || !saved.startsWith("ENC(") || !saved.endsWith(")")) {
                null
            } else {
                saved.removePrefix("ENC(").removeSuffix(")").reversed()
            }
    }

    private val ctx = ApplicationProvider.getApplicationContext<Context>()
    private val scopes = mutableListOf<CoroutineScope>()

    /** One file per test; DataStore allows only one instance per file in the process. */
    private val store = PreferenceDataStoreFactory.create { File(ctx.filesDir, "tresor-${System.nanoTime()}.preferences_pb") }

    private fun start(vault: TokenEncryption = Fake(), cipher: TrustCipher = testTrustCipher()): TokenStore =
        startParts(vault, cipher).store().also { it.waitOnStart() }

    private fun startParts(vault: TokenEncryption = Fake(), cipher: TrustCipher = testTrustCipher()): TokenParts {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO).also { scopes += it }
        return testTokenParts(store, vault, TestDevice(ctx, store, cipher), scope).also { it.store().waitOnStart() }
    }

    private fun stored(): Preferences = runBlocking { store.data.first() }

    private fun put(plaintext: String? = null, secret: String? = null) = runBlocking {
        store.edit {
            it[TokenStore.SERVER_URL] = "https://brick.example"
            plaintext?.let { k -> it[TokenStore.AUTH_TOKEN] = k }
            secret?.let { g -> it[TokenStore.AUTH_TOKEN_ENC] = g }
        }
        Unit
    }

    @After
    fun tearDown() = scopes.forEach { it.cancel() }

    @Test
    fun `a plaintext token of older versions never counts and is removed at start`() {
        put(plaintext = "altes-token-123")
        val prefs = start()
        assertEquals("A plaintext token does not count as a sign-in", "", runBlocking { prefs.tokenNow() })
        assertEquals("", runBlocking { prefs.authToken.first() })
        assertTrue("There was something to remove", runBlocking { prefs.adoptOldToken() })
        assertNull("The plaintext must be gone", stored()[TokenStore.AUTH_TOKEN])
        assertNull("Nothing is taken over from the plaintext", stored()[TokenStore.AUTH_TOKEN_ENC])
        assertFalse("On the second start there is nothing left to do", runBlocking { prefs.adoptOldToken() })
    }

    @Test
    fun `address and name lie only encrypted, old plaintexts are taken over at start`() {
        put()
        runBlocking { store.edit { it[TokenStore.USERNAME] = "brickfan" } }
        val prefs = start()
        val p = stored()
        assertNull("The address is still in plaintext after the start", p[TokenStore.SERVER_URL])
        assertNull("The name is still in plaintext after the start", p[TokenStore.USERNAME])
        for (secret in listOf(p[TokenStore.SERVER_URL_SECRET], p[TokenStore.USERNAME_SECRET]))
            assertTrue(
                "Ciphertext missing or reveals the value: $secret",
                secret != null && "brick" !in secret && "brickfan" !in secret
            )
        assertEquals("https://brick.example", runBlocking { prefs.serverUrlNow() })
        assertEquals("brickfan", runBlocking { prefs.username.first() })

        runBlocking {
            prefs.saveServerUrl("https://brick.example/neu")
            prefs.saveUsername("anna")
        }
        val after = stored()
        assertFalse(TokenStore.SERVER_URL in after.asMap() || TokenStore.USERNAME in after.asMap())
        val newValue = start()
        assertEquals("https://brick.example/neu", runBlocking { newValue.serverUrlNow() })
        assertEquals("anna", runBlocking { newValue.username.first() })
    }

    /** The details under their own key, the pins under another: as on the device (SecurityModule). */
    private var locked = false
    private val twoKey = TrustCipher(info = {
        if (locked) throw IOException("Keystore gerade nicht bereit")
        ByteArray(32) { 3 }
    }) { ByteArray(32) { 7 } }

    @Test
    fun `address and name of earlier versions go under the unlock key`() {
        runBlocking {
            store.edit {
                it[TokenStore.SERVER_URL_ENC] = testTrustCipher().encrypt("https://brick.example", "angabe:server_url_enc")!!
                it[TokenStore.USERNAME_ENC] = testTrustCipher().encrypt("brickfan", "angabe:username_enc")!!
            }
        }
        val prefs = start(cipher = twoKey)
        assertEquals("https://brick.example", runBlocking { prefs.serverUrlNow() })
        assertEquals("brickfan", runBlocking { prefs.username.first() })
        val p = stored()
        assertFalse("The earlier form is gone", TokenStore.SERVER_URL_ENC in p.asMap() || TokenStore.USERNAME_ENC in p.asMap())
        assertEquals(
            VaultFinding.Readable("https://brick.example"),
            twoKey.openDetail(p[TokenStore.SERVER_URL_SECRET]!!, TokenStore.SERVER_URL_SECRET.name)
        )
        assertEquals(
            "Not under the key of the pins",
            null,
            testTrustCipher().decrypt(p[TokenStore.SERVER_URL_SECRET]!!, "angabe:server_url_geheim")
        )
    }

    @Test
    fun `locked the earlier form stays and the new one applies after unlocking`() {
        put()
        locked = true
        val before = start(cipher = twoKey)
        assertEquals("A plaintext of an older version stays readable", "https://brick.example", runBlocking { before.serverUrlNow() })
        assertEquals("Locked: not taken over, but not lost either", "https://brick.example", stored()[TokenStore.SERVER_URL])
        locked = false
        val after = start(cipher = twoKey)
        assertEquals("https://brick.example", runBlocking { after.serverUrlNow() })
        assertNull(stored()[TokenStore.SERVER_URL])
        locked = true
        assertEquals("Locked, the address is not readable", "", runBlocking { start(cipher = twoKey).serverUrlNow() })
        assertTrue("And yet not deleted", TokenStore.SERVER_URL_SECRET in stored().asMap())
        locked = false
        assertEquals("https://brick.example", runBlocking { start(cipher = twoKey).serverUrlNow() })
    }

    @Test
    fun `an empty old entry is removed but does not count as a takeover`() {
        put(plaintext = "")
        val prefs = start()
        assertFalse(runBlocking { prefs.adoptOldToken() })
        assertFalse(TokenStore.AUTH_TOKEN in stored().asMap())
        assertEquals("", runBlocking { prefs.tokenNow() })
    }

    @Test
    fun `saving stores only encrypted now`() {
        put(plaintext = "alt")
        val prefs = start()
        runBlocking { prefs.saveAuthToken("neu") }
        assertNull("The old plaintext disappears on writing", stored()[TokenStore.AUTH_TOKEN])
        assertEquals("ENC(uen)", stored()[TokenStore.AUTH_TOKEN_ENC])
        assertEquals("neu", runBlocking { start().tokenNow() })
    }

    @Test
    fun `the read path tries the encrypted value first`() {
        put(plaintext = "alt", secret = "ENC(uen)")
        assertEquals("neu", runBlocking { start().tokenNow() })
    }

    @Test
    fun `sign-out removes both entries`() {
        put(plaintext = "alt", secret = "ENC(uen)")
        val parts = startParts()
        runBlocking { parts.writer.clearSession() }
        assertFalse(TokenStore.AUTH_TOKEN in stored().asMap())
        assertFalse(TokenStore.AUTH_TOKEN_ENC in stored().asMap())
        assertEquals("Signed in again via the old stock", "", runBlocking { start().tokenNow() })
    }

    @Test
    fun `an entry that cannot be decrypted counts as no token`() {
        put(secret = "ENC(sinnlos)")
        assertEquals("", runBlocking { start(Fake(broken = true)).tokenNow() })
    }

    /** Strict like the device: encrypts only as long as [locked] says no. */
    private class Strict(val locked: () -> Boolean) : TokenEncryption {
        override fun encrypt(plaintext: String): String {
            check(!locked()) { "Device locked" }
            return "S(" + plaintext.reversed() + ")"
        }
        override fun decrypt(saved: String): String? =
            saved.takeIf { it.startsWith("S(") }?.removePrefix("S(")?.removeSuffix(")")?.reversed()
    }

    @Test
    fun `a token under the old key goes under the strict one at start`() {
        put(secret = "ENC(tla)")
        var locked = true
        val vault = UnlockVault(Strict { locked }, Fake())
        runBlocking { start(vault).adoptOldToken() }
        assertEquals("Locked, the old stock stays as it is", "ENC(tla)", stored()[TokenStore.AUTH_TOKEN_ENC])

        locked = false
        val prefs = start(vault)
        runBlocking { prefs.adoptOldToken() }
        val secret = stored()[TokenStore.AUTH_TOKEN_ENC]!!
        assertFalse("Re-keyed: $secret", vault.stale(secret))
        assertEquals("alt", runBlocking { start(vault).tokenNow() })
    }

    /** Not only at the next start: unlocking (ACTION_USER_PRESENT) levels up right away. */
    @Test
    fun `after unlocking a token under the old key goes under the strict one immediately`() {
        put(secret = "ENC(tla)")
        var locked = true
        val old = Fake()
        val vault = UnlockVault(Strict { locked }, old)
        val prefs = start(vault)
        runBlocking { prefs.upgradeToken() }
        assertEquals("Locked, it stays as it is", "ENC(tla)", stored()[TokenStore.AUTH_TOKEN_ENC])
        assertEquals("Locked, the old key stays", 0, old.forget)

        locked = false
        runBlocking { prefs.upgradeToken() }
        val secret = stored()[TokenStore.AUTH_TOKEN_ENC]!!
        assertFalse("Upgraded without restart: $secret", vault.stale(secret))
        assertEquals("alt", runBlocking { prefs.tokenNow() })
        assertEquals("The old key is deleted afterwards", 1, old.forget)
    }
}
