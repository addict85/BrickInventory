package ch.brickinventoryapp.security

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.security.ProviderException

/**
 * A fingerprint added since the screen lock last confirmed is noticed, over a process end too, and only the screen
 * lock's confirmation settles it. The Keystore is a fake that forgets its key on every enrolment, as the real one
 * does for a key only biometrics open.
 *
 * Counter-checks (patches under test-counterchecks/):
 *   A  changed() treating „none enrolled“ like a first run → red „the first fingerprint counts as new …“
 *   B  confirmed() leaving the state after a failed create() → red „a watch key that cannot be made …“
 */
class BiometricEnrollmentTest {
    private class Device : EnrollmentKey {
        var fingers = 0
        var refuses = false
        private var madeWith: Int? = null

        override fun enrolled() = fingers > 0
        override fun create() {
            if (refuses) throw ProviderException("no key")
            madeWith = fingers
        }
        override fun delete() {
            madeWith = null
        }
        override fun invalidated() = madeWith != fingers
    }

    private val folder = File(System.getProperty("java.io.tmpdir"), "bim-enrol-${System.nanoTime()}").apply { mkdirs() }
    private val device = Device()

    /** A new process each time: only the file and the Keystore remember. */
    private fun watch() = BiometricEnrollment(File(folder, "watch"), device)

    @After
    fun tearDown() {
        folder.deleteRecursively()
    }

    @Test
    fun `what is enrolled at the first run is the baseline, one more counts as new until confirmed`() {
        device.fingers = 1
        assertFalse(watch().changed())
        assertFalse(watch().changed())
        device.fingers = 2
        assertTrue(watch().changed())
        assertTrue("asking does not settle it", watch().changed())
        watch().confirmed()
        assertFalse(watch().changed())
    }

    @Test
    fun `the first fingerprint counts as new, and so does removing the last`() {
        assertFalse(watch().changed())
        device.fingers = 1
        assertTrue(watch().changed())
        watch().confirmed()
        assertFalse(watch().changed())
        device.fingers = 0
        assertTrue(watch().changed())
        watch().confirmed()
        assertFalse(watch().changed())
    }

    @Test
    fun `a watch key that cannot be made reports no change forever but starts over`() {
        device.fingers = 1
        assertFalse(watch().changed())
        device.fingers = 2
        device.refuses = true
        watch().confirmed()
        assertFalse(watch().changed())
        device.refuses = false
        assertFalse("a new baseline", watch().changed())
        device.fingers = 3
        assertEquals(true, watch().changed())
    }
}
