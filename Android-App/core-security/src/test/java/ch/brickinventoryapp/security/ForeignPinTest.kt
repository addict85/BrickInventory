package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.fingerprintReadable
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

/**
 * The rule for a fingerprint from a source anyone can make (QR code, share link): a system root and the pin already
 * confirmed for the host count at once, any other root only once its last 32 hex characters are typed in.
 *
 * Counter-checks (16.12.2026, each alone, seen red):
 *   A  the `typed` branch dropped → red “a foreign root counts only once typed in”
 *   B  a confirmed pin of the host ignored (system roots only) → red “the host's confirmed pin counts …”
 *   C  with a confirmed pin the system roots asked as well → red “… another root does not replace it”
 */
class ForeignPinTest {

    private fun fp(seed: Int) = Base64.getEncoder().encodeToString(ByteArray(32) { (it * 11 + seed).toByte() })
    private val system = fp(1)
    private val own = fp(2)
    private val roots = SystemRoots { it == system }
    private fun typed(f: String) = fingerprintReadable(f).replace(":", "").takeLast(32)

    @Test
    fun `a system root counts without typing`() {
        assertTrue(foreignPinCounts(system, confirmed = null, systemRoots = roots))
    }

    @Test
    fun `a foreign root counts only once typed in`() {
        assertFalse(foreignPinCounts(own, confirmed = null, systemRoots = roots))
        assertFalse("another root's transcript", foreignPinCounts(own, null, roots, typed(system)))
        assertTrue(foreignPinCounts(own, confirmed = null, systemRoots = roots, typed = typed(own)))
    }

    @Test
    fun `the host's confirmed pin counts, another root does not replace it`() {
        assertTrue(foreignPinCounts(own, confirmed = own, systemRoots = roots))
        assertFalse("a system root in place of the confirmed pin", foreignPinCounts(system, confirmed = own, systemRoots = roots))
    }
}
