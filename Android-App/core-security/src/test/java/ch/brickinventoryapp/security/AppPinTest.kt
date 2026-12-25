package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.util.PinOutcome
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.io.IOException
import java.util.Base64

/**
 * The app PIN for devices without a screen lock: it wraps the store key a second time, locked it reports „not right
 * now“ (never „gone“, which would make a new key), wrong tries slow down and the last one erases.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   D  failed() without the attempts file → red “from the third wrong try on, the next one waits”
 *
 * Counter-checks (planned, verify in test phase):
 *   A  PinVault.layer() ignoring enabled() → red “turning on wraps the store key under the PIN”
 *   B  PinVault.openBytes() returning null while locked → red “locked, the store key is not right now, not gone”
 *   C  unlock() without check() (any PIN opens) → red “a wrong PIN opens nothing and counts”
 *   E  MAX_ATTEMPTS check removed → red “the tenth wrong try erases …”
 *   F  turnOff() deleting the file before checking the PIN → red “turning off needs the right PIN …”
 *   G  PinVault.stale() always false → red “turning off unwraps the store key again”
 *   H  delayMillis() without the cap → red “the wait doubles and stops at a quarter of an hour”
 */
class AppPinTest {

    private val folder = File(System.getProperty("java.io.tmpdir"), "bim-pin-${System.nanoTime()}").apply { mkdirs() }
    private val keyFile = File(folder, "store.key")
    private var now = 1_000_000L
    private val pin = AppPin(File(folder, "app_pin"), clock = { now }, iterations = 1_000)
    private val store = StoreKey(keyFile, PinVault(PlainVault(), pin))
    private var erased = 0

    @After
    fun tearDown() {
        folder.deleteRecursively()
    }

    /** Stands in for the Keystore vaults: readable Base64 behind a brand. */
    private class PlainVault : TokenEncryption {
        override fun encrypt(plaintext: String): String = "k:" + Base64.getEncoder().encodeToString(plaintext.toByteArray())
        override fun decrypt(saved: String): String? =
            if (saved.startsWith("k:")) String(Base64.getDecoder().decode(saved.removePrefix("k:"))) else null
    }

    private fun unlock(value: String) = pin.unlock(value) { erased++ }

    @Test
    fun `turning on wraps the store key under the PIN`() {
        val before = store.fetch()
        assertEquals(PinOutcome.Ok, pin.turnOn(PIN, PIN, store))
        assertTrue(keyFile.readText().startsWith(AppPin.PREFIX))
        assertFalse("the key from turning on stays for this process", pin.locked())
        assertArrayEquals("the same store key, only wrapped again", before, StoreKey(keyFile, PinVault(PlainVault(), pin)).fetch())
    }

    @Test
    fun `a PIN of the wrong form or a different repetition sets nothing`() {
        for ((first, second) in listOf("12345" to "12345", "12345a" to "12345a", "123456" to "123457", "1".repeat(13) to "1".repeat(13))) {
            assertEquals(first, PinOutcome.Invalid, pin.turnOn(first, second, store))
        }
        assertFalse(pin.enabled())
    }

    @Test
    fun `locked, the store key is not right now, not gone`() {
        store.fetch().fill(0)
        pin.turnOn(PIN, PIN, store)
        pin.dropKey()
        assertTrue(pin.locked())
        val fresh = StoreKey(keyFile, PinVault(PlainVault(), pin))
        try {
            fresh.fetch()
            fail("a locked PIN must not let a new store key be made")
        } catch (_: IOException) {
            // expected: the stores wait for the PIN
        }
        assertTrue("the wrapped key is still on disk", keyFile.readText().startsWith(AppPin.PREFIX))
        assertEquals(VaultFinding.LockedState, PinVault(PlainVault(), pin).open(keyFile.readText()))
    }

    @Test
    fun `the right PIN opens the store again`() {
        val before = store.fetch()
        pin.turnOn(PIN, PIN, store)
        pin.dropKey()
        assertEquals(PinOutcome.Ok, unlock(PIN))
        assertArrayEquals(before, StoreKey(keyFile, PinVault(PlainVault(), pin)).fetch())
    }

    @Test
    fun `a wrong PIN opens nothing and counts`() {
        pin.turnOn(PIN, PIN, store)
        pin.dropKey()
        assertEquals(PinOutcome.Wrong(AppPin.MAX_ATTEMPTS - 1), unlock("000000"))
        assertEquals(PinOutcome.Wrong(AppPin.MAX_ATTEMPTS - 2), unlock("000001"))
        assertTrue(pin.locked())
        assertEquals("the right PIN resets the count", PinOutcome.Ok, unlock(PIN))
        pin.dropKey()
        assertEquals(PinOutcome.Wrong(AppPin.MAX_ATTEMPTS - 1), unlock("000000"))
    }

    @Test
    fun `from the third wrong try on, the next one waits`() {
        pin.turnOn(PIN, PIN, store)
        pin.dropKey()
        repeat(AppPin.FREE_ATTEMPTS - 1) { unlock("000000") }
        assertEquals(PinOutcome.Wait(30), unlock("000000"))
        assertEquals("even the right PIN waits", PinOutcome.Wait(30), unlock(PIN))
        now += 30_000
        assertEquals(PinOutcome.Ok, unlock(PIN))
    }

    @Test
    fun `the wait doubles and stops at a quarter of an hour`() {
        assertEquals(0L, AppPin.delayMillis(AppPin.FREE_ATTEMPTS - 1))
        assertEquals(30_000L, AppPin.delayMillis(AppPin.FREE_ATTEMPTS))
        assertEquals(60_000L, AppPin.delayMillis(AppPin.FREE_ATTEMPTS + 1))
        assertEquals(15 * 60_000L, AppPin.delayMillis(AppPin.MAX_ATTEMPTS + 20))
    }

    @Test
    fun `the tenth wrong try erases and turns the PIN off`() {
        pin.turnOn(PIN, PIN, store)
        pin.dropKey()
        var last: PinOutcome = PinOutcome.Ok
        repeat(AppPin.MAX_ATTEMPTS) {
            now += 60 * 60_000L
            last = unlock("000000")
        }
        assertEquals(PinOutcome.Exhausted, last)
        assertEquals(1, erased)
        assertFalse(pin.enabled())
        assertFalse(pin.locked())
    }

    @Test
    fun `turning off needs the right PIN and unwraps the store key again`() {
        val before = store.fetch()
        pin.turnOn(PIN, PIN, store)
        pin.dropKey()
        assertEquals(PinOutcome.Wrong(AppPin.MAX_ATTEMPTS - 1), pin.turnOff("999999", store) { erased++ })
        assertTrue(pin.enabled())
        assertEquals(PinOutcome.Ok, pin.turnOff(PIN, store) { erased++ })
        assertFalse(pin.enabled())
        assertFalse(keyFile.readText().startsWith(AppPin.PREFIX))
        assertArrayEquals(before, StoreKey(keyFile, PinVault(PlainVault(), pin)).fetch())
    }

    @Test
    fun `turning off unwraps the store key again`() {
        store.fetch().fill(0)
        pin.turnOn(PIN, PIN, store)
        val vault = PinVault(PlainVault(), pin)
        val sealed = keyFile.readText()
        assertFalse("sealed under an enabled PIN is current", vault.stale(sealed))
        pin.turnOff(PIN, store) { erased++ }
        val plain = keyFile.readText()
        assertNotEquals(sealed, plain)
        assertFalse(vault.stale(plain))
        assertTrue("a PIN wrapping without a PIN is stale", vault.stale(sealed))
    }

    private companion object {
        const val PIN = "482913"
    }
}
