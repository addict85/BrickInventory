package ch.brickinventoryapp.auth

import android.app.KeyguardManager
import androidx.core.content.getSystemService
import androidx.fragment.app.FragmentActivity
import ch.brickinventoryapp.model.step.StepAction
import ch.brickinventoryapp.model.util.EnrollmentWatch
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowLooper

/**
 * App lock and step guard wired to the device as the activity builds them: the keyguard decides whether anything
 * is asked, the Android Keystore is missing under Robolectric (a device without a usable key).
 *
 * Counter-checks (each made by hand, the named test turned red):
 *   A  unlockWithDevicesLock() without the `isDeviceSecure` check → "without a screen lock the app opens at once"
 *     (next never ran: no key to ask with)
 *   AppUnlocking.attempts() calling next() when the key is missing → "with a screen lock but no key the app stays
 *     locked" (opened)
 *   BiometricScreenLock.secure() returning false → "a step the server opens without a key asks for the screen lock"
 *     (the follow-up question came instead of the prompt)
 */
@RunWith(RobolectricTestRunner::class)
class DeviceLockTest {

    private val activity = Robolectric.buildActivity(FragmentActivity::class.java).setup().get()
    private val texts = UnlockTexts("Entsperren", "Fingerabdruck", "Bildschirmsperre")

    private val unchanged = object : EnrollmentWatch {
        override fun changed() = false
        override fun confirmed() = Unit
    }

    private fun screenLock(on: Boolean) {
        shadowOf(activity.getSystemService<KeyguardManager>()).setIsDeviceSecure(on)
    }

    @Test
    fun `without a screen lock the app opens at once`() {
        screenLock(false)
        var opened = 0
        unlockWithDevicesLock(activity, unchanged, texts) { opened++ }
        assertEquals(1, opened)
    }

    @Test
    fun `with a screen lock but no key the app stays locked`() {
        screenLock(true)
        var opened = 0
        unlockWithDevicesLock(activity, unchanged, texts) { opened++ }
        ShadowLooper.idleMainLooper()
        assertEquals(0, opened)
    }

    @Test
    fun `a step the server opens without a key asks for the screen lock`() {
        screenLock(true)
        val guard = DevicesStepProtection(activity, Dispatchers.Unconfined, enrollment = unchanged) { "Bitte bestätigen" }
        var done = 0
        guard.confirm("Gutschein-PIN", StepAction.VOUCHER) { done++ }
        ShadowLooper.idleMainLooper()
        assertEquals("not before the prompt answered", 0, done)
        assertNull("no follow-up question on a secured device", guard.withoutLock.waiting.value)
        // The fragment that holds androidx.biometric's prompt; its package moved between versions, its name did not.
        val prompt = activity.supportFragmentManager.fragments.map { it.javaClass.simpleName }
        assertEquals("the system prompt is up", listOf("BiometricFragment"), prompt)
    }
}
