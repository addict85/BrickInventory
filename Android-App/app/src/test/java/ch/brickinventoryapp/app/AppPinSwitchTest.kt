package ch.brickinventoryapp.app

import ch.brickinventoryapp.app.di.AppPinSwitch
import ch.brickinventoryapp.dataapi.session.GuestShares
import ch.brickinventoryapp.dataapi.session.UnsentEdits
import ch.brickinventoryapp.dataremote.device.SessionEnd
import ch.brickinventoryapp.dataremote.redemption.QueuedLogout
import ch.brickinventoryapp.dataremote.redemption.RedemptionJob
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.model.util.PinOutcome
import ch.brickinventoryapp.security.AppPin
import ch.brickinventoryapp.security.PinVault
import ch.brickinventoryapp.security.StoreKey
import ch.brickinventoryapp.security.TokenEncryption
import ch.brickinventoryapp.state.session.SessionRepository
import ch.brickinventoryapp.state.testing.SessionFake
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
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
 * try shreds the store key and signs out before the lock opens, over a hanging server and a process end.
 *
 * Counter-checks:
 *   A  lockNow() without the enabled() guard → red „without a PIN locking wipes nothing“
 *   B  unlock() not calling lockWipe.restore() → red „locking wipes the secrets, the right PIN restores them“
 *   D  erase() with pin.forget() before the sign-out → red „while the server hangs the token is gone and the lock stays …“
 *   E  erase() without signOut.run() → red „while the server hangs …“ (the token waits for the server)
 *   F  erase() signing out without UnsentEdits.DROP → red „the last wrong PIN …“ (edits kept that nothing can read)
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
    private val pin = AppPin(File(folder, "app_pin"), uptime = { now }, devicesStart = { 1 }, iterations = 1_000)
    private val store = StoreKey(File(folder, "store.key"), PinVault(PlainVault(), pin))
    private val lockWipe = LockWipe()
    private val session = SessionFake()

    /** What happened at the server's end and to the token, in order. */
    private val signOut = mutableListOf<String>()
    private val queued = QueuedLogout(
        source = { RedemptionJob("https://brick.example", "SECRET") },
        planner = { signOut += "queued" },
        end = object : SessionEnd {
            override suspend fun clearSession() {
                signOut += "token gone"
            }
        },
    )
    private var wiped = 0
    private var restored = 0
    private val switch = AppPinSwitch(pin, store, lockWipe, queued, session, Dispatchers.Unconfined).also {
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
        assertEquals(listOf("queued", "token gone"), signOut)
        assertEquals(1, session.logouts)
        assertEquals("edits not sent yet are erased too, not announced as kept", UnsentEdits.DROP, session.unsent)
        assertEquals("nothing is left to guard", false to false, switch.enabled.value to switch.locked.value)
    }

    @Test
    fun `while the server hangs the token is gone and the lock stays, and the next process finishes the erase`() = runBlocking {
        store.fetch()
        assertEquals(PinOutcome.Ok, switch.turnOn(PIN, PIN))
        pin.dropKey()
        val logoutAnswers = Job()
        val hanging = AppPinSwitch(
            pin,
            store,
            lockWipe,
            queued,
            object : SessionRepository by session {
                override fun logout(guestShares: GuestShares, unsent: UnsentEdits): Job = logoutAnswers
            },
            Dispatchers.Unconfined,
        )
        val waiting = launch(Dispatchers.Unconfined) {
            repeat(AppPin.MAX_ATTEMPTS) {
                now += DAY
                hanging.unlock("999999")
            }
        }
        try {
            assertEquals("the token does not wait for the server", listOf("queued", "token gone"), signOut)
            assertTrue("signed in or not, the app stays locked until everything is gone", pin.locked())
            assertEquals(PinOutcome.Exhausted, pin.unlock(PIN))

            // The process ends here: a new one has the same files and nothing in memory.
            val files = AppPin(File(folder, "app_pin"), uptime = { now }, devicesStart = { 1 }, iterations = 1_000)
            val next = AppPinSwitch(files, store, lockWipe, queued, session, Dispatchers.Unconfined)
            assertTrue(next.locked.value)
            next.finishErase()
            assertEquals(1, session.logouts)
            assertEquals(false to false, next.enabled.value to next.locked.value)
            next.finishErase()
            assertEquals("nothing left to finish", 1, session.logouts)
        } finally {
            // The erase cannot be cancelled: without an answer a red assertion would hang the run instead of ending it.
            logoutAnswers.complete()
        }
        waiting.join()
    }

    private companion object {
        const val PIN = "482915"
        const val DAY = 24L * 60 * 60 * 1000
    }
}
