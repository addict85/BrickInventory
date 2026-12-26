package ch.brickinventoryapp.security

import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.UserNotAuthenticatedException
import ch.brickinventoryapp.model.util.EnrollmentWatch
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.io.IOException
import java.security.ProviderException
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Strict mode: the store key sits under a key that only works shortly after an authentication. Without one
 * the stores report „not right now“ (IOException), never „gone“; switching needs one and leaves the
 * mode unchanged without it; deleting the mode file does not open the strict wrapping.
 *
 * Counter-checks:
 *   A  StrictVault.layer() ignores enabled() → red „turning on wraps the store key under the strict key“
 *   B  StrictLock.open() returns null on UserNotAuthenticatedException → red „… deleting the mode file alone
 *      opens nothing“ (the locked check answers first elsewhere; here a new key would drop the stock)
 *   C  turnOn() keeps the flag after a failed rewrap → red „without an authentication turning on fails …“
 *   D  StrictVault.stale() always false → red „a strict wrapping left by a crash …“ (turnOff rewraps itself)
 *   E  StrictLock.renew() removed (usable/seal only rethrow) → red „a removed screen lock renews the strict key …“
 *   F  (20.12.2026, not yet run) settleDefault() ignoring freshInstall (always OFFER) → red „a fresh install with a
 *      screen lock starts strict …“
 *   G  settleDefault() turning strict on despite an existing store key → red „an existing install keeps its choice
 *      and is offered once“ (enabled, and the store key would need a re-wrap nobody authenticated for)
 *   H  offerAnswered() not writing the choice → red „… offered once“ (the offer is still pending)
 *   I  settleDefault() deciding without a screen lock → red „without a screen lock nothing is decided …“
 *   K  WatchedKey.cipher() not asking the watch → red „a new fingerprint keeps the strict data shut …“
 *   J  startStrict() without its catch → red „a fresh install whose strict key cannot be made …“ (the exception)
 */
class StrictLockTest {

    private val folder = File(System.getProperty("java.io.tmpdir"), "bim-strict-${System.nanoTime()}").apply { mkdirs() }
    private val file = File(folder, "ablage.schluessel")

    @After
    fun tearDown() {
        folder.deleteRecursively()
    }

    /** A software AES key that throws like the Keystore while [authenticated] is false. */
    private class FakeAuthKey : AuthBoundKey {
        var authenticated = true
        var invalidated = false
        private var key: SecretKey? = null

        override fun exists() = key != null
        override fun create() {
            invalidated = false
            key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        }
        override fun delete() {
            key = null
        }
        override fun cipher(mode: Int, iv: ByteArray?): Cipher {
            val k = key ?: throw KeyPermanentlyInvalidatedException("gone")
            if (invalidated) throw KeyPermanentlyInvalidatedException("screen lock replaced")
            if (!authenticated) throw UserNotAuthenticatedException("not authenticated")
            return Cipher.getInstance("AES/GCM/NoPadding").apply {
                if (iv == null) init(mode, k) else init(mode, k, GCMParameterSpec(128, iv))
            }
        }
    }

    /** Stands in for UnlockVault: readable Base64 behind a brand. */
    private class PlainVault : TokenEncryption {
        override fun encrypt(plaintext: String): String = "p:" + Base64.getEncoder().encodeToString(plaintext.toByteArray())
        override fun decrypt(saved: String): String? =
            if (saved.startsWith("p:")) String(Base64.getDecoder().decode(saved.removePrefix("p:"))) else null
    }

    private val auth = FakeAuthKey()
    private val strict = StrictLock(File(folder, "strict_lock"), auth)
    private fun store() = StoreKey(file, StrictVault(PlainVault(), strict))
    private fun stored() = file.readText()

    @Test
    fun `turning on wraps the store key under the strict key, the same key stays readable`() {
        val before = store().fetch()
        strict.turnOn(store())
        assertTrue("strict wrapping on disk", stored().startsWith(StrictLock.PREFIX))
        assertArrayEquals(before, store().fetch())
        assertFalse(store().newCreated)
    }

    @Test
    fun `without an authentication the store key is not right now, never gone`() {
        val before = store().fetch()
        strict.turnOn(store())
        auth.authenticated = false
        assertTrue("DeviceLock reports locked", strict.locked())
        try {
            store().fetch()
            fail("must wait for an authentication")
        } catch (_: IOException) {
            // expected: the outbox retries
        }
        assertTrue("nothing rewritten while waiting", stored().startsWith(StrictLock.PREFIX))
        auth.authenticated = true
        assertFalse(strict.locked())
        assertArrayEquals(before, store().fetch())
    }

    @Test
    fun `without an authentication turning on fails and the mode stays off`() {
        val before = store().fetch()
        auth.authenticated = false
        try {
            strict.turnOn(store())
            fail("turning on needs an authentication")
        } catch (_: IOException) {
            // expected
        }
        assertFalse(strict.enabled())
        assertFalse(stored().startsWith(StrictLock.PREFIX))
        assertArrayEquals(before, store().fetch())
    }

    @Test
    fun `turning off unwraps, and deleting the mode file alone opens nothing`() {
        val before = store().fetch()
        strict.turnOn(store())
        File(folder, "strict_lock").delete()
        auth.authenticated = false
        try {
            store().fetch()
            fail("the strict wrapping still needs an authentication")
        } catch (_: IOException) {
            // expected
        }
        File(folder, "strict_lock").writeText("1")
        auth.authenticated = true
        strict.turnOff(store())
        assertFalse(strict.enabled())
        assertFalse(auth.exists())
        assertFalse(stored().startsWith(StrictLock.PREFIX))
        auth.authenticated = false
        assertArrayEquals("off, the key opens without an authentication", before, store().fetch())
    }

    @Test
    fun `a strict wrapping left by a crash after the mode went is renewed on the next read`() {
        val before = store().fetch()
        strict.turnOn(store())
        File(folder, "strict_lock").delete()
        assertArrayEquals(before, store().fetch())
        assertFalse("the strict wrapping stays without the mode", stored().startsWith(StrictLock.PREFIX))
    }

    @Test
    fun `an invalidated strict key counts as gone and starts a new store key`() {
        val before = store().fetch()
        strict.turnOn(store())
        auth.delete()
        auth.create()
        val after = store()
        val now = after.fetch()
        assertTrue(after.newCreated)
        assertFalse(before.contentEquals(now))
    }

    @Test
    fun `a removed screen lock renews the strict key, the old stock is gone and the mode stays on`() {
        val before = store().fetch()
        strict.turnOn(store())
        auth.invalidated = true
        assertTrue("locked until the next authentication", strict.locked())
        assertFalse("renewed", auth.invalidated)
        val after = store()
        val now = after.fetch()
        assertTrue(after.newCreated)
        assertFalse(before.contentEquals(now))
        assertTrue(strict.enabled())
        assertTrue("sealed under the new key", stored().startsWith(StrictLock.PREFIX))
        assertArrayEquals(now, store().fetch())
    }

    @Test
    fun `a new fingerprint keeps the strict data shut until the screen lock confirms, and loses nothing`() {
        val enrollment = object : EnrollmentWatch {
            var new = false
            override fun changed() = new
            override fun confirmed() {
                new = false
            }
        }
        val watched = StrictLock(File(folder, "strict_lock"), WatchedKey(auth, enrollment))
        fun stores() = StoreKey(file, StrictVault(PlainVault(), watched))
        val before = stores().fetch()
        watched.turnOn(stores())
        enrollment.new = true
        assertTrue("the finger just unlocked the device, the data stays shut", watched.locked())
        try {
            stores().fetch()
            fail("a new finger must not open the data")
        } catch (_: IOException) {
            // expected
        }
        enrollment.confirmed()
        assertFalse(watched.locked())
        assertArrayEquals("nothing was thrown away", before, stores().fetch())
    }

    @Test
    fun `a fresh install with a screen lock starts strict, and its first store key is sealed`() {
        strict.settleDefault(freshInstall = true, deviceSecure = true, storeExists = false)
        assertTrue("strict by default", strict.enabled())
        assertFalse("nothing to offer", strict.offerPending())
        val first = store().fetch()
        assertTrue("sealed under the strict key", stored().startsWith(StrictLock.PREFIX))
        assertArrayEquals(first, store().fetch())
    }

    @Test
    fun `an existing install keeps its choice and is offered once`() {
        store().fetch()
        strict.settleDefault(freshInstall = false, deviceSecure = true, storeExists = true)
        assertFalse("an update changes nothing by itself", strict.enabled())
        assertTrue(strict.offerPending())
        strict.offerAnswered()
        assertFalse("answered", strict.offerPending())
        StrictLock(File(folder, "strict_lock"), auth).settleDefault(freshInstall = false, deviceSecure = true, storeExists = true)
        assertFalse("the next start does not ask again", strict.offerPending())

        val other = StrictLock(File(folder, "strict_other"), FakeAuthKey())
        other.settleDefault(freshInstall = true, deviceSecure = true, storeExists = true)
        assertFalse("a store key already exists: no silent switch", other.enabled())
        assertTrue(other.offerPending())
    }

    @Test
    fun `without a screen lock nothing is decided until one exists`() {
        strict.settleDefault(freshInstall = true, deviceSecure = false, storeExists = false)
        assertFalse(strict.enabled())
        assertFalse(strict.offerPending())
        strict.settleDefault(freshInstall = true, deviceSecure = true, storeExists = false)
        assertTrue("decided once the lock exists", strict.enabled())
    }

    @Test
    fun `an install already strict is not offered, one whose strict key cannot be made is`() {
        store().fetch()
        strict.turnOn(store())
        strict.settleDefault(freshInstall = false, deviceSecure = true, storeExists = true)
        assertFalse(strict.offerPending())

        val broken = object : AuthBoundKey by FakeAuthKey() {
            override fun create() {
                throw ProviderException("no secure lock after all")
            }
        }
        val failing = StrictLock(File(folder, "strict_broken"), broken)
        failing.settleDefault(freshInstall = true, deviceSecure = true, storeExists = false)
        assertFalse(failing.enabled())
        assertTrue("offered instead", failing.offerPending())
    }
}
