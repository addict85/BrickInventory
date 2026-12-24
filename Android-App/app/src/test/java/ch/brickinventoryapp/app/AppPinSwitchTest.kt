package ch.brickinventoryapp.app

import ch.brickinventoryapp.app.di.AppPinSwitch
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.model.util.PinOutcome
import ch.brickinventoryapp.security.AppPin
import ch.brickinventoryapp.security.PinVault
import ch.brickinventoryapp.security.StoreKey
import ch.brickinventoryapp.security.TokenEncryption
import ch.brickinventoryapp.state.testing.SessionFake
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.Base64

/**
 * The settings' PIN switch over the real [AppPin]: what the screens read (on, locked) follows every step, locking
 * drops the secrets from memory only while a PIN guards them, the right PIN brings them back, and the last wrong
 * try shreds the store key and signs out.
 *
 * Counter-checks:
 *   A  lockNow() without the enabled() guard → red „without a PIN locking wipes nothing“
 *   B  unlock() not calling lockWipe.restore() → red „locking wipes the secrets, the right PIN restores them“
 *   C  erase() without store.renew() → red „the last wrong PIN shreds the store key and signs out“
 */
class AppPinSwitchTest {

    /** Stands in for the Keystore vault: readable Base64 behind a brand. */
    private class PlainVault : TokenEncryption {
        override fun encrypt(plaintext: String): String = "k:" + Base64.getEncoder().encodeToString(plaintext.toByteArray())
        override fun decrypt(saved: String): String? =
            if (saved.startsWith("k:")) String(Base64.getDecoder().decode(saved.removePrefix("k:"))) else null
    }

    private val folder = File(System.getProperty("java.io.tmpdir"), "bim-pin-switch-${System.nanoTime()}").apply { mkdirs() }
    private var now = 1_000L
    private val pin = AppPin(File(folder, "app_pin"), clock = { now }, iterations = 1_000)
    private val store = StoreKey(File(folder, "store.key"), PinVault(PlainVault(), pin))
    private val lockWipe = LockWipe()
    private val session = SessionFake()
    private var wiped = 0
    private var restored = 0
    private val switch = AppPinSwitch(pin, store, lockWipe, session, Dispatchers.Unconfined).also {
        lockWipe.register(wipe = { wiped++ }, restore = { restored++ })
    }

    @After
    fun tearDown() {
        folder.deleteRecursively()
    }

    @Test
    fun `without a PIN locking wipes nothing`() {
        switch.lockNow()
        assertEquals(0, wiped)
        assertFalse(switch.enabled.value)
        assertFalse(switch.locked.value)
    }

    @Test
    fun `locking wipes the secrets, the right PIN restores them`() = runBlocking {
        store.fetch()
        assertEquals(PinOutcome.Ok, switch.turnOn(PIN, PIN))
        assertEquals(true to false, switch.enabled.value to switch.locked.value)

        pin.dropKey()
        switch.lockNow()
        assertEquals(1, wiped)
        assertTrue("the screens see the lock", switch.locked.value)

        assertEquals(PinOutcome.Wrong(AppPin.MAX_ATTEMPTS - 1), switch.unlock("999999"))
        assertEquals("a wrong PIN restores nothing", 0, restored)
        assertEquals(PinOutcome.Ok, switch.unlock(PIN))
        assertEquals(1, restored)
        assertFalse(switch.locked.value)

        assertEquals(PinOutcome.Ok, switch.turnOff(PIN))
        assertFalse(switch.enabled.value)
        assertEquals("turning off signs nobody out", 0, session.logouts)
    }

    @Test
    fun `the last wrong PIN shreds the store key and signs out`() = runBlocking {
        store.fetch()
        assertEquals(PinOutcome.Ok, switch.turnOn(PIN, PIN))
        pin.dropKey()
        switch.lockNow()
        val renewals = store.state

        var last: PinOutcome = PinOutcome.Ok
        repeat(AppPin.MAX_ATTEMPTS) {
            now += DAY
            last = switch.unlock("999999")
        }
        assertEquals(PinOutcome.Exhausted, last)
        assertEquals("the store key is renewed", renewals + 1, store.state)
        assertEquals(1, session.logouts)
        assertEquals("nothing is left to guard", false to false, switch.enabled.value to switch.locked.value)
    }

    private companion object {
        const val PIN = "482915"
        const val DAY = 24L * 60 * 60 * 1000
    }
}
