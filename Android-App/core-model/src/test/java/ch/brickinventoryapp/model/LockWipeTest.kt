package ch.brickinventoryapp.model

import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.coroutines.cancellation.CancellationException

/**
 * When the device locks, every holder drops its secret, even if one before it fails; the failure only
 * means that holder reloads lazily. catchUnlessCancelled catches failures but lets a cancellation through.
 *
 * Counter-checks (seen red):
 *   LockWipe.wipe() without catchUnlessCancelled → red “a failing holder keeps no other secret in memory”
 *   catchUnlessCancelled without its CancellationException branch → red “a cancellation is not swallowed”
 */
class LockWipeTest {

    @Test
    fun `a failing holder keeps no other secret in memory`() {
        val wiped = mutableListOf<String>()
        val restored = mutableListOf<String>()
        val wipe = LockWipe()
        wipe.register({ wiped += "token" }, { restored += "token" })
        wipe.register({ error("keystore busy") })
        wipe.register({ wiped += "pins" })
        wipe.wipe()
        assertEquals(listOf("token", "pins"), wiped)
        wipe.restore()
        assertEquals(listOf("token"), restored)
    }

    @Test
    fun `a cancellation is not swallowed, a failure is`() {
        assertTrue(catchUnlessCancelled { error("broken") }.isFailure)
        val passed = try {
            catchUnlessCancelled { throw CancellationException("left the screen") }
            false
        } catch (_: CancellationException) {
            true
        }
        assertTrue("a cancellation is not swallowed", passed)
    }
}
