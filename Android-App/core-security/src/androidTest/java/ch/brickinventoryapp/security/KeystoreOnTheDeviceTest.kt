package ch.brickinventoryapp.security

import android.app.KeyguardManager
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.KeyStore
import java.util.UUID
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory

/**
 * The vault on the real AndroidKeyStore: the app's key spec is accepted, the round trip works,
 * and the key never leaves the Keystore. Robolectric replaces the Keystore with a bundle in memory
 * (Keychain), so the unit tests cannot see a spec the platform rejects or an exportable key.
 *
 * Counter-checks (not measurable locally, no emulator; CI job geraetetests):
 *   vaultSpec with setKeySize(128) → red “the key is AES-256 for GCM only”;
 *   KeystoreTokenVault.encrypt without updateAAD → red “the round trip keeps the text …” (open fails on the AAD);
 *   forgetNow() as a no-op → red “a forgotten key opens nothing any more”;
 *   on a device without a screen lock (the emulator), KeystoreTokenVault without the
 *     fallback → red „Keystore key generation failed“ (CI run 46178987821).
 */
@RunWith(AndroidJUnit4::class)
class KeystoreOnTheDeviceTest {

    private val alias = "test-${UUID.randomUUID()}"
    private val keystore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    @After fun tearDown() {
        keystore.deleteEntry(alias)
    }

    private fun key(): SecretKey = (keystore.getEntry(alias, null) as KeyStore.SecretKeyEntry).secretKey

    @Test
    fun theRoundTripKeepsTheTextAndEveryCiphertextDiffers() {
        val vault = KeystoreTokenVault(alias)
        val first = vault.encrypt("bearer-geheim")
        val second = vault.encrypt("bearer-geheim")
        assertTrue("the current format with AAD", first.startsWith("a1:"))
        assertFalse("the plaintext stands in the ciphertext", "bearer-geheim" in first)
        assertNotEquals("the Keystore chose no fresh IV", first, second)
        assertEquals(VaultFinding.Readable("bearer-geheim"), vault.open(first))
        assertEquals("a fresh vault on the same alias reads it", "bearer-geheim", KeystoreTokenVault(alias).decrypt(second))
        assertFalse(vault.stale(first))
    }

    @Test
    fun theKeyIsAes256ForGcmOnlyAndCannotBeExported() {
        // As the app wires it: the emulator has no screen lock, so this also covers the fallback.
        val keyguard = InstrumentationRegistry.getInstrumentation().targetContext.getSystemService(KeyguardManager::class.java)
        KeystoreTokenVault(alias, onlyUnlocked = true, deviceSecure = { keyguard.isDeviceSecure }).encrypt("x")
        val key = key()
        assertNull("the key material left the Keystore", key.encoded)
        val info = SecretKeyFactory.getInstance(key.algorithm, "AndroidKeyStore").getKeySpec(key, KeyInfo::class.java) as KeyInfo
        assertEquals("the key is AES-256 for GCM only", 256, info.keySize)
        assertArrayEquals(arrayOf(KeyProperties.BLOCK_MODE_GCM), info.blockModes)
        assertArrayEquals(arrayOf(KeyProperties.ENCRYPTION_PADDING_NONE), info.encryptionPaddings)
        assertEquals(KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT, info.purposes)
        assertFalse("outbox and sign-out run without a user", info.isUserAuthenticationRequired)
    }

    @Test
    fun aForgottenKeyOpensNothingAnyMore() {
        val vault = KeystoreTokenVault(alias)
        val saved = vault.encrypt("bearer-geheim")
        vault.forgetNow()
        assertFalse("the alias is still in the Keystore", keystore.containsAlias(alias))
        assertEquals(VaultFinding.Gone, KeystoreTokenVault(alias, readOnly = true).open(saved))
    }

    @Test
    fun theStoreKeyIsWrappedOnDiskAndTheSameAfterARestart() {
        val file = File(InstrumentationRegistry.getInstrumentation().targetContext.noBackupFilesDir, "$alias.schluessel")
        try {
            val first = StoreKey(file, KeystoreTokenVault(alias)).forTarget("bestand.db")
            val hex = first.joinToString("") { "%02x".format(it) }
            assertFalse("the derived key stands on disk", hex in String(file.readBytes(), Charsets.US_ASCII))
            // A new process: nothing in memory, only the wrapped file and the Keystore.
            val again = StoreKey(file, KeystoreTokenVault(alias))
            assertArrayEquals(first, again.forTarget("bestand.db"))
            assertFalse("a key read back is not new", again.newCreated)
            val cipher = StoreCipher { again.forTarget("dateien") }
            assertArrayEquals("inhalt".toByteArray(), cipher.decrypt(cipher.encrypt("inhalt".toByteArray(), "a.bin"), "a.bin"))
            assertNull("a file under a foreign name is read", cipher.decrypt(cipher.encrypt("inhalt".toByteArray(), "a.bin"), "b.bin"))
        } finally {
            file.delete()
        }
    }
}
