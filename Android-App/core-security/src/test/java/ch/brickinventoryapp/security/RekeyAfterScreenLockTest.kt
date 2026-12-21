package ch.brickinventoryapp.security

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.ProviderException
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * A token stored while the device had no screen lock sits under a key without the unlocked
 * condition. Once a lock exists, the start re-encrypts it under a new alias that is only
 * ever created with the condition, and the weak key is deleted. Sign-out drops both aliases.
 *
 * Counter-checks (JUnit locally, each measured red once):
 *   rekey-never          stale() back to `!startsWith(PREFIX_AAD)` → red „with a lock the weak ciphertext is stale“
 *   rekey-weak-alias     writeKey() always via key() → red „the new key carries the condition“
 *   weak-key-stays       forgetLegacyStock() of KeystoreTokenVault empty → red „the weak key is gone“
 *   forget-keeps-locked  forgetNow() deletes only alias → red „sign-out drops the locked alias too“
 */
class RekeyAfterScreenLockTest {

    /** Android 12–14: refuses the condition without a lock; remembers each key's condition. */
    private class Device : Keychain {
        var secure = false
        val keys = mutableMapOf<String, SecretKey>()
        val condition = mutableMapOf<String, Boolean>()
        override fun fetch(alias: String) = keys[alias]
        override fun generate(alias: String, onlyUnlocked: Boolean): SecretKey {
            if (onlyUnlocked && !secure) throw ProviderException("Keystore key generation failed")
            condition[alias] = onlyUnlocked
            return KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { keys[alias] = it }
        }
        override fun delete(alias: String) {
            keys.remove(alias)
            condition.remove(alias)
        }
    }

    private val device = Device()
    private val vault = UnlockVault(
        KeystoreTokenVault("t", onlyUnlocked = true, keychain = device, deviceSecure = { device.secure }),
        KeystoreTokenVault("alt", readOnly = true, keychain = device),
    )

    /** What LegacyTokenTakeover does at start: stale → open → encrypt → drop the legacy key. */
    private fun start(saved: String): String {
        if (!vault.stale(saved)) return saved
        val clear = (vault.open(saved) as VaultFinding.Readable).plaintext
        return vault.encrypt(clear).also {
            check(!vault.stale(it))
            vault.forgetLegacyStock()
        }
    }

    @Test
    fun `a token from a device without a lock moves under the condition once a lock exists`() {
        val weak = vault.encrypt("bearer")
        assertEquals("precondition: the fallback key has no condition", false, device.condition["t"])
        assertFalse("without a lock nothing better is possible", vault.stale(weak))

        device.secure = true
        assertTrue("with a lock the weak ciphertext is stale", vault.stale(weak))
        val strong = start(weak)

        assertEquals("the token stays readable", VaultFinding.Readable("bearer"), vault.open(strong))
        assertEquals("the new key carries the condition", mapOf("t_sperre" to true), device.condition)
        assertNull("the weak key is gone", device.fetch("t"))
        assertEquals("the next start changes nothing", strong, start(strong))
    }

    @Test
    fun `sign-out drops the locked alias too`() {
        device.secure = true
        val saved = vault.encrypt("bearer")
        vault.forgetNow()
        assertTrue("sign-out drops the locked alias too", device.keys.isEmpty())
        assertEquals(VaultFinding.Gone, vault.open(saved))
    }
}
