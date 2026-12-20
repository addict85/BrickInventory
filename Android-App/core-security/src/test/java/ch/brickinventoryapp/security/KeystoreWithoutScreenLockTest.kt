package ch.brickinventoryapp.security

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.security.ProviderException
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * Android 12–14 refuses keys bound to an unlocked device when there is no screen lock.
 * Without a lock the vault falls back to a key without the condition; with a lock the
 * refusal stays an error, so the condition is never dropped on a lockable device.
 *
 * Counter-checks (JUnit locally):
 *   unlocked-key-without-fallback   create() without the catch → red „without a screen lock …“
 *   unlocked-key-fallback-always    the deviceSecure() check removed → red „with a screen lock …“
 */
class KeystoreWithoutScreenLockTest {

    /** Like the Keystore of Android 12–14 on a device without a lock: the condition is refused. */
    private class NoLockKeychain : Keychain {
        val keys = mutableMapOf<String, SecretKey>()
        val asked = mutableListOf<Boolean>()
        override fun fetch(alias: String) = keys[alias]
        override fun generate(alias: String, onlyUnlocked: Boolean): SecretKey {
            asked += onlyUnlocked
            if (onlyUnlocked) throw ProviderException("Keystore key generation failed")
            return KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { keys[alias] = it }
        }
        override fun delete(alias: String) { keys.remove(alias) }
    }

    @Test
    fun `without a screen lock the token is stored under a key without the condition`() {
        val chain = NoLockKeychain()
        val vault = KeystoreTokenVault("t", onlyUnlocked = true, keychain = chain, deviceSecure = { false })
        assertEquals("bearer", vault.decrypt(vault.encrypt("bearer")))
        assertEquals("asked with the condition first, then without", listOf(true, false), chain.asked)
    }

    @Test
    fun `with a screen lock the refusal stays an error`() {
        val chain = NoLockKeychain()
        val vault = KeystoreTokenVault("t", onlyUnlocked = true, keychain = chain, deviceSecure = { true })
        assertThrows(ProviderException::class.java) { vault.encrypt("bearer") }
        assertEquals(listOf(true), chain.asked)
    }
}
