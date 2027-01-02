package ch.brickinventoryapp.app

import ch.brickinventoryapp.app.widget.hiddenByLock
import ch.brickinventoryapp.auth.AppLock
import ch.brickinventoryapp.auth.AppPinMode
import ch.brickinventoryapp.model.util.PinOutcome
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The home screen widget shows no amounts behind either of the app's locks: the device's screen lock with its
 * deadline, or the app's own PIN for a device that has none.
 *
 * Counter-checks:
 *   A  hiddenByLock() without the PIN → red “the app PIN hides the amounts …”
 *   B  hiddenByLock() without the app lock → red “the app lock hides them …”
 */
class WidgetLockTest {

    private class Lock(private val minutes: Int, private val since: Long?) : AppLock.Store {
        override fun minutes() = minutes
        override fun setMinutes(minutes: Int) = Unit
        override fun backgroundSince() = since
        override fun rememberBackground(since: Long?) = Unit
        override fun backgroundStart(): Int? = null
        override fun rememberBackgroundStart(start: Int?) = Unit
        override fun locked() = false
        override fun setLocked(on: Boolean) = Unit
    }

    private class Pin(on: Boolean) : AppPinMode {
        override val enabled = MutableStateFlow(on)
        override val locked = MutableStateFlow(false)
        override suspend fun unlock(pin: String) = PinOutcome.Ok
        override suspend fun turnOn(pin: String, repeated: String) = PinOutcome.Ok
        override suspend fun turnOff(pin: String) = PinOutcome.Ok
        override fun lockNow() { locked.value = enabled.value }
    }

    private val off = Lock(minutes = 0, since = null)

    @Test
    fun `the app PIN hides the amounts as soon as the app leaves the front`() {
        val pin = Pin(on = true)
        assertEquals("in front, unlocked", false, hiddenByLock(off, pin))
        pin.lockNow()
        assertEquals("left: the home screen shows nothing", true, hiddenByLock(off, pin))
    }

    @Test
    fun `the app lock hides them without a PIN, and without either they show`() {
        val none = Pin(on = false).also { it.lockNow() }
        assertEquals(true, hiddenByLock(Lock(minutes = 5, since = 1L), none))
        assertEquals(false, hiddenByLock(off, none))
    }
}
