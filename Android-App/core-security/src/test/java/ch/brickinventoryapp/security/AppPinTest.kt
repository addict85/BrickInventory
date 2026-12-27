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
import java.nio.file.Files
import java.util.Base64

/**
 * The app PIN for devices without a screen lock: it wraps the store key a second time, locked it reports „not right
 * now“ (never „gone“, which would make a new key), wrong tries slow down and after the last one nothing opens.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   D  failed() without the attempts file → red “from the third wrong try on, the next one waits”
 *
 * Counter-checks (patches under test-counterchecks/):
 *   E  unlock() without the exhausted() check → red “after the tenth wrong try no PIN opens …”
 *   I  waitSeconds() not comparing the device start → red “a restart of the device starts the wait anew …”
 *   J  turnOff() deleting the PIN file before the re-wrap → red “a process end while turning off …”
 *   K  record() writing in place (measured 27.12.2026) → red “the count of wrong tries is replaced whole …”
 *
 * Counter-checks (not measured):
 *   A  PinVault.layer() ignoring enabled() → red “turning on wraps the store key under the PIN”
 *   B  PinVault.openBytes() returning null while locked → red “locked, the store key is not right now, not gone”
 *   C  unlock() without check() (any PIN opens) → red “a wrong PIN opens nothing and counts”
 *   F  turnOff() deleting the file before checking the PIN → red “turning off needs the right PIN …”
 *   G  PinVault.stale() always false → red “turning off unwraps the store key again”
 *   H  delayMillis() without the cap → red “the wait doubles and stops at a quarter of an hour”
 */
class AppPinTest {

    private val folder = File(System.getProperty("java.io.tmpdir"), "bim-pin-${System.nanoTime()}").apply { mkdirs() }
    private val keyFile = File(folder, "store.key")
    private var now = 1_000_000L
    private var starts: Int? = 7
    private val pin = AppPin(File(folder, "app_pin"), uptime = { now }, devicesStart = { starts }, iterations = 1_000)
    private val store = StoreKey(keyFile, PinVault(PlainVault(), pin))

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

    private fun unlock(value: String) = pin.unlock(value)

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
    fun `a restart of the device starts the wait anew, and an unreadable boot counter does not extend it forever`() {
        pin.turnOn(PIN, PIN, store)
        pin.dropKey()
        repeat(AppPin.FREE_ATTEMPTS) { unlock("000000") }
        starts = 8
        now += 60 * 60_000L
        assertEquals("the clock of another boot proves nothing", PinOutcome.Wait(30), unlock(PIN))
        now += 29_000
        assertEquals(PinOutcome.Wait(1), unlock(PIN))
        now = 5_000
        assertEquals("a clock behind the stored time counts from here", PinOutcome.Wait(30), unlock(PIN))
        starts = null
        assertEquals(PinOutcome.Wait(30), unlock(PIN))
        now += 30_000
        assertEquals(PinOutcome.Ok, unlock(PIN))
    }

    @Test
    fun `a wait of an older version, stored with the wall clock, counts anew`() {
        pin.turnOn(PIN, PIN, store)
        pin.dropKey()
        File(folder, "app_pin_attempts").writeText("3;1790000000000")
        assertEquals(PinOutcome.Wait(30), unlock(PIN))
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
    fun `after the tenth wrong try no PIN opens, not even in a new process, until the erase is done`() {
        pin.turnOn(PIN, PIN, store)
        pin.dropKey()
        var last: PinOutcome = PinOutcome.Ok
        repeat(AppPin.MAX_ATTEMPTS) {
            now += 60 * 60_000L
            last = unlock("000000")
        }
        assertEquals(PinOutcome.Exhausted, last)
        assertTrue("still the lock: the caller has not erased yet", pin.locked())
        now += 60 * 60_000L
        val next = process()
        assertTrue("the next process sees the unfinished erase", next.exhausted())
        assertEquals("the right PIN opens nothing any more", PinOutcome.Exhausted, next.unlock(PIN))
        assertTrue(next.locked())

        next.forget()
        assertFalse(next.exhausted())
        assertFalse(next.enabled())
    }

    @Test
    fun `the count of wrong tries is replaced whole, never written in place`() {
        pin.turnOn(PIN, PIN, store)
        pin.dropKey()
        unlock("000000")
        val attempts = File(folder, "app_pin_attempts")
        // A second name for the same bytes: whatever is written in place, and could be cut off half way, shows up here.
        val before = File(folder, "before")
        Files.createLink(before.toPath(), attempts.toPath())
        val count = before.readText()
        unlock("000001")
        assertEquals("the old bytes were never touched", count, before.readText())
        assertTrue(attempts.readText().startsWith("2;"))
        // What a kill between writing and renaming leaves behind counts for nothing.
        File(folder, "app_pin_attempts.tmp").writeText("")
        assertEquals(PinOutcome.Wait(30), process().unlock("000002"))
    }

    @Test
    fun `turning off needs the right PIN and unwraps the store key again`() {
        val before = store.fetch()
        pin.turnOn(PIN, PIN, store)
        pin.dropKey()
        assertEquals(PinOutcome.Wrong(AppPin.MAX_ATTEMPTS - 1), pin.turnOff("999999", store))
        assertTrue(pin.enabled())
        assertEquals(PinOutcome.Ok, pin.turnOff(PIN, store))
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
        pin.turnOff(PIN, store)
        val plain = keyFile.readText()
        assertNotEquals(sealed, plain)
        assertFalse(vault.stale(plain))
        assertTrue("a PIN wrapping without a PIN is stale", vault.stale(sealed))
    }

    @Test
    fun `a process end while turning off leaves the PIN's salt until the store key is written without it`() {
        val before = store.fetch()
        pin.turnOn(PIN, PIN, store)
        var atWrite = false
        val watching = object : TokenEncryption by PlainVault() {
            override fun encryptBytes(plaintext: ByteArray): String {
                atWrite = File(folder, "app_pin").isFile
                throw IOException("process ends here")
            }
        }
        try {
            pin.turnOff(PIN, StoreKey(keyFile, PinVault(watching, pin)))
            fail("the re-wrap did not get through")
        } catch (_: IOException) {
            // expected
        }
        assertTrue("the file with the salt is still there while the store key is re-wrapped", atWrite)
        val next = process()
        assertEquals("the PIN still opens what it wrapped", PinOutcome.Ok, next.unlock(PIN))
        assertArrayEquals(before, StoreKey(keyFile, PinVault(PlainVault(), next)).fetch())
    }

    /** The same files as a new process finds them: without the key in memory. */
    private fun process() =
        AppPin(File(folder, "app_pin"), uptime = { now }, devicesStart = { starts }, iterations = 1_000)

    private companion object {
        const val PIN = "482913"
    }
}
