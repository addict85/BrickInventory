package ch.brickinventoryapp.dataremote

import android.content.Context
import android.content.SharedPreferences
import android.os.Looper
import androidx.core.content.edit
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.dataremote.device.DeviceMirror
import ch.brickinventoryapp.dataremote.device.DeviceTrust
import ch.brickinventoryapp.dataremote.device.trustEntries
import ch.brickinventoryapp.dataremote.testing.testTrustCipher
import ch.brickinventoryapp.model.trust.sheetPinKey
import ch.brickinventoryapp.security.TrustCipher
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.IOException

/**
 * The pin set and the user-CA switch carry a seal under a key that works only unlocked. Whoever holds only the
 * locked key (it must work for TLS in the background) can write an entry but not its seal: at the first unlocked
 * start every entry goes and the user confirms anew. What the app itself records while locked stays in memory until
 * it can be sealed, so it costs no pin. A restart is a new instance on the same SharedPreferences.
 *
 * Counter-checks (measured 25.12.2026, patches in test-counterchecks/):
 *   A  checkSeal() taking every set as covered → red „a pin planted while locked …“ (the planted pin applies)
 *   B  trustEntries() without USER_CA_SECRET → red „a user-CA switch planted while locked …“
 *   C  rememberPin() without its checkSeal() → red „an unlocked write never seals a planted entry along“
 *   D  sealFits() accepting a missing seal → red „a set without any seal …“
 *   E  DeviceTrust reading the trust file without moveTrustEntries() → red „trust entries of an older install move …“
 *   F  write() without a seal removing the old one, as before → red „a leaf a background job records …“
 *   G  checkSeal() without sealHeld() → red „what was recorded while locked is sealed …“
 *   H  checkSeal() keeping unsecured on a broken seal → red „a leaf recorded beside a planted pin …“
 *   I  userCaAllowed() ignoring userCaWithdrawn → red „user CAs switched off while locked …“
 *   J  write() sealing in a second edit → red „the file never holds entries its seal does not cover“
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

    /** What whoever holds only the locked key writes past the app: a valid entry under a valid name, no seal. */
    private fun plant(key: String, value: String) = mirror.edit(commit = true) {
        val entry = DeviceTrust(DeviceMirror(ctx), testTrustCipher()).pinEntry(key)
        putString(entry, testTrustCipher().encrypt(value, DeviceTrust.PIN_PREFIX + key))
    }

    private fun start(cipher: TrustCipher = testTrustCipher()) = DeviceTrust(DeviceMirror(ctx), cipher).also { it.prepare() }

    @Test
    fun `a pin planted while locked does not survive the first unlocked start`() {
        start().rememberPin(host, fp)
        plant(planted, evil)
        val whileLocked = start(locked)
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
        mirror.edit(commit = true) {
            putString(DeviceTrust.USER_CA_SECRET, testTrustCipher().encrypt(LegacyNames.ENABLED_MARKER, DeviceTrust.USER_CA))
        }
        assertTrue("locked, the planted switch applies", start(locked).userCaAllowed())
        assertFalse("the planted switch counts", start().userCaAllowed())
    }

    @Test
    fun `an unlocked write never seals a planted entry along`() {
        start().rememberPin(host, fp)
        plant(planted, evil)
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

    /** The phone locks and unlocks while the process lives on; the unlocked key throws in between. */
    private var phoneLocked = false
    private fun lockable() = TrustCipher(info = { if (phoneLocked) throw IOException("device locked") else ByteArray(32) { 7 } }) {
        ByteArray(32) { 7 }
    }

    private val leaf = "sha256/LEAFLEAFLEAFLEAFLEAFLEAFLEAFLEAFLEAFLEAFLEA="

    @Test
    fun `a leaf a background job records while locked does not cost the pins`() {
        val app = start(lockable()).apply { rememberPin(host, fp) }
        phoneLocked = true
        app.rememberPin(sheetPinKey(host), leaf)
        assertEquals("locked, it applies already", leaf, app.pin(sheetPinKey(host)))

        val next = start()
        assertEquals("the server's pin is gone: a signed-in app would ask for its own server", fp, next.pin(host))
        assertNull("the unsealed leaf never reached the file", next.pin(sheetPinKey(host)))
    }

    @Test
    fun `what was recorded while locked is sealed once the same process works unlocked`() {
        val app = start(lockable()).apply { rememberPin(host, fp) }
        phoneLocked = true
        app.rememberPin(sheetPinKey(host), leaf)
        phoneLocked = false
        assertEquals(fp, app.pin(host))

        val next = start()
        assertEquals("the leaf was not sealed after unlocking", leaf, next.pin(sheetPinKey(host)))
        assertEquals(fp, next.pin(host))
    }

    @Test
    fun `a leaf recorded beside a planted pin falls with it`() {
        start().rememberPin(host, fp)
        plant(planted, evil)
        phoneLocked = true
        val app = start(lockable())
        assertEquals("locked, the planted pin applies", evil, app.pin(planted))
        app.rememberPin(sheetPinKey(planted), leaf)
        phoneLocked = false
        assertNull(app.pin(planted))
        assertNull("what a planted pin let through got sealed", app.pin(sheetPinKey(planted)))
        assertNull(start().pin(sheetPinKey(planted)))
    }

    @Test
    fun `user CAs switched off while locked stay off and lose no pin`() {
        val app = start(lockable()).apply {
            rememberPin(host, fp)
            setUserCa(true)
        }
        phoneLocked = true
        app.setUserCa(false)
        assertFalse("off counts at once", app.userCaAllowed())
        phoneLocked = false
        assertFalse(app.userCaAllowed())
        val next = start()
        assertFalse("off was not written after unlocking", next.userCaAllowed())
        assertEquals(fp, next.pin(host))
    }

    @Test
    fun `the file never holds entries its seal does not cover`() {
        val app = start().apply { rememberPin(host, fp) }
        val unsealed = mutableListOf<String?>()
        val watcher = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
            // A process killed at this moment leaves exactly this file behind.
            if (testTrustCipher().seal(mirror.trustEntries()) != mirror.getString(DeviceTrust.TRUST_SEAL, null)) unsealed += key
        }
        mirror.registerOnSharedPreferenceChangeListener(watcher)
        app.rememberPin(sheetPinKey(host), leaf)
        app.setUserCa(true)
        shadowOf(Looper.getMainLooper()).idle()
        mirror.unregisterOnSharedPreferenceChangeListener(watcher)
        assertEquals("a write without its seal: a kill here costs every pin", emptyList<String?>(), unsealed)
    }
}
