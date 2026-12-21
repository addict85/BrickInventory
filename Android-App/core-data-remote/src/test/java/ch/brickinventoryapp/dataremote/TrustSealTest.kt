package ch.brickinventoryapp.dataremote

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.dataremote.device.DeviceMirror
import ch.brickinventoryapp.dataremote.device.DeviceTrust
import ch.brickinventoryapp.dataremote.testing.testTrustCipher
import ch.brickinventoryapp.security.TrustCipher
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.IOException

/**
 * The pin set and the user-CA switch carry a seal under a key that works only unlocked. Whoever holds only the
 * locked key (it must work for TLS in the background) can write an entry but not its seal: at the first unlocked
 * start every entry goes and the user confirms anew. A restart is a new instance on the same SharedPreferences.
 *
 * Counter-checks (20.12.2026, not yet run):
 *   A  checkSeal() returning at once → red „a pin planted while locked …“ (the planted pin applies)
 *   B  trustEntries() without USER_CA_SECRET → red „a user-CA switch planted while locked …“
 *   C  changeTrust() without its checkSeal() → red „an unlocked write never seals a planted entry along“
 *      (the planted pin is sealed with the new one and survives)
 *   D  checkSeal() writing a fresh seal when none is stored (adopting) → red „a set without any seal …“
 *   E  DeviceTrust reading the trust file without moveTrustEntries() → red „trust entries of an older install move …“
 *      (the pin is gone); moveTrustEntries() leaving the design copy → red there too (the design file keeps a pin)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class TrustSealTest {

    private val ctx = ApplicationProvider.getApplicationContext<Context>()
    private val mirror: SharedPreferences = ctx.getSharedPreferences(DeviceMirror.TRUST_FILE, Context.MODE_PRIVATE)
    private val design: SharedPreferences = ctx.getSharedPreferences(DeviceMirror.FILE, Context.MODE_PRIVATE)
    private val host = "brick.example.org:443"
    private val planted = "boese.example.org:443"
    private val fp = "sha256/AAAABBBBCCCCDDDDEEEEFFFFGGGGHHHHIIIIJJJJKKK="
    private val evil = "sha256/ZZZZYYYYXXXXWWWWVVVVUUUUTTTTSSSSRRRRQQQQPPP="

    /** The same locked key as [testTrustCipher], but the unlocked one throws: the device is locked. */
    private val locked = TrustCipher(info = { throw IOException("device locked") }) { ByteArray(32) { 7 } }

    @Before
    fun empty() {
        mirror.edit(commit = true) { clear() }
        design.edit(commit = true) { clear() }
    }

    private fun start(cipher: TrustCipher = testTrustCipher()) = DeviceTrust(DeviceMirror(ctx), cipher).also { it.prepare() }

    @Test
    fun `a pin planted while locked does not survive the first unlocked start`() {
        start().rememberPin(host, fp)
        val whileLocked = start(locked)
        whileLocked.rememberPin(planted, evil)
        assertEquals("locked, TLS cannot wait for the check", evil, whileLocked.pin(planted))

        val unlocked = start()
        assertNull("the planted pin counts", unlocked.pin(planted))
        assertNull("the whole set goes, the user confirms the own server anew", unlocked.pin(host))
        assertFalse("nothing left of the set on disk", mirror.all.keys.any { it.startsWith(DeviceTrust.PIN_NAME_PREFIX) })
    }

    @Test
    fun `trust entries of an older install move into the trust file with a valid seal`() {
        start().rememberPin(host, fp)
        start().setUserCa(true)
        // As an install before the trust file wrote it: every trust entry in the design mirror, beside design values.
        design.edit(commit = true) {
            mirror.all.forEach { (k, v) -> if (v is Boolean) putBoolean(k, v) else putString(k, v.toString()) }
            putString("sprache", "de")
        }
        mirror.edit(commit = true) { clear() }

        val g = start()
        assertEquals("the pin survives the move, its seal still matches", fp, g.pin(host))
        assertTrue("and so does the switch", g.userCaAllowed())
        assertEquals("only design values stay in the design mirror", setOf("sprache"), design.all.keys)
        assertTrue(mirror.contains(DeviceTrust.TRUST_SEAL))
    }

    @Test
    fun `a user-CA switch planted while locked does not survive the first unlocked start`() {
        start().rememberPin(host, fp)
        start(locked).setUserCa(true)
        assertFalse("the planted switch counts", start().userCaAllowed())
    }

    @Test
    fun `an unlocked write never seals a planted entry along`() {
        start().rememberPin(host, fp)
        start(locked).rememberPin(planted, evil)
        // No prepare(): the first thing this process does is a write.
        DeviceTrust(DeviceMirror(ctx), testTrustCipher()).rememberPin("neu.example.org:443", fp)
        val g = start()
        assertNull("the planted pin was sealed along", g.pin(planted))
        assertEquals("the write after the check stays", fp, g.pin("neu.example.org:443"))
    }

    @Test
    fun `what the app wrote unlocked survives every restart`() {
        start().apply {
            rememberPin(host, fp)
            setUserCa(true)
        }
        repeat(2) {
            val g = start()
            assertEquals(fp, g.pin(host))
            assertTrue(g.userCaAllowed())
        }
        assertTrue("sealed", mirror.contains(DeviceTrust.TRUST_SEAL))
    }

    @Test
    fun `a set without any seal counts as planted`() {
        val g0 = start()
        g0.rememberPin(host, fp)
        mirror.edit(commit = true) { remove(DeviceTrust.TRUST_SEAL) }
        assertNull("a missing seal is no seal", start().pin(host))
    }
}
