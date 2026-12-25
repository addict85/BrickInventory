package ch.brickinventoryapp.dataremote

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.dataremote.device.DeviceMirror
import ch.brickinventoryapp.dataremote.device.DeviceTrust
import ch.brickinventoryapp.dataremote.device.trustEntries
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
import java.util.Base64

/**
 * Pins (TOFU) and the switch „trust user CAs“ lie encrypted in the mirror
 * of the device mirror; plaintext of older versions is taken over once and deleted.
 * What cannot be decrypted means „no pin“ or „switch off“ — the
 * user confirms anew, an uncheckable value never counts as trust. A restart is
 * a new instance on the same SharedPreferences. Where a test edits the file as the app would have written it,
 * [resealAsApp] gives the edit a valid seal, so the check named in the test decides, not the seal (TrustSealTest).
 *
 * Counter-checks (Robolectric, each measured red once):
 *   A  rememberPin() additionally writes the plaintext → red
 *                                    “pin and switch do not lie in plaintext”
 *   trust-unreadable-allowed       userCaAllowed() takes an unreadable value as
 *                                    „on“ → red “a changed value does not count”
 *   trust-without-binding           TrustCipher does not bind the name → red
 *                                    “a ciphertext under a foreign name does not count”
 *   trust-plaintext-stays        the takeover does not delete the plaintext → red
 *                                    “plaintext is taken over once”
 *   trust-marker-skipped      the marker is not checked → red “plaintext
 *                                    placed later does not count”
 *   trust-error-as-plaintext    rememberPin() stores plaintext when encryption
 *                                    fails → red “without a key nothing stays …”
 *   code-pin-over-old-connection   holdBefore() does not call the listeners → red “a pin from the
 *                                    code applies only via a new connection”
 *   pin-names-without-adoption        prepare() without adoptPinNames() → red “a pin
 *                                    of an earlier version goes under a name …”
 *   pin-name-with-host                pinEntry() appends host and port again → red “no
 *                                    entry names the server”
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class TrustEncryptedTest {

    private val ctx = ApplicationProvider.getApplicationContext<Context>()
    private val mirror: SharedPreferences =
        ctx.getSharedPreferences(DeviceMirror.TRUST_FILE, Context.MODE_PRIVATE)
    private val design: SharedPreferences = ctx.getSharedPreferences(DeviceMirror.FILE, Context.MODE_PRIVATE)
    private val host = "brick.example.org:443"
    private val fp = "sha256/AAAABBBBCCCCDDDDEEEEFFFFGGGGHHHHIIIIJJJJKKK="

    @Before
    fun empty() {
        mirror.edit(commit = true) { clear() }
        design.edit(commit = true) { clear() }
    }

    /** As at app start: new instance, prepare() before the first connection setup. */
    private fun start(cipher: TrustCipher = testTrustCipher()): DeviceTrust {
        return DeviceTrust(DeviceMirror(ctx), cipher).also { it.prepare() }
    }

    /** The seal the app itself would write over the file as it stands now. */
    private fun resealAsApp() = mirror.edit(commit = true) {
        putString(DeviceTrust.TRUST_SEAL, testTrustCipher().seal(mirror.trustEntries()))
    }

    private fun plaintextOnDisk(): List<String> =
        mirror.all.filter { (k, v) -> k == DeviceTrust.USER_CA || k.startsWith(DeviceTrust.PIN_PREFIX) || v == fp }
            .map { (k, v) -> "$k=$v" }

    @Test
    fun `pin and switch do not lie in plaintext and survive the restart`() {
        val g = start()
        g.rememberPin(host, fp)
        g.setUserCa(true)
        assertEquals("Pin and switch are not in plaintext", emptyList<String>(), plaintextOnDisk())
        val newValue = start()
        assertEquals(fp, newValue.pin(host))
        assertTrue(newValue.userCaAllowed())
        newValue.setUserCa(false)
        assertFalse("Off stays off", start().userCaAllowed())
    }

    @Test
    fun `a changed value does not count, not even with a foreign key`() {
        start().apply {
            rememberPin(host, fp)
            setUserCa(true)
        }
        val entry = start().pinEntry(host)!!
        mirror.edit(commit = true) {
            putString(DeviceTrust.USER_CA_SECRET, flip(mirror.getString(DeviceTrust.USER_CA_SECRET, null)!!))
            putString(entry, "kein-base64-%%%")
        }
        resealAsApp()
        val g = start()
        assertFalse("a changed value does not count as „on“", g.userCaAllowed())
        assertNull("an unreadable pin is no pin — the user confirms anew", g.pin(host))

        start().apply {
            rememberPin(host, fp)
            setUserCa(true)
        }
        assertNull("Foreign key: no pin", start(testTrustCipher(8)).pin(host))
        assertFalse("Foreign key: switch off", start(testTrustCipher(8)).userCaAllowed())
    }

    @Test
    fun `a ciphertext under a foreign name does not count`() {
        val other = "anderer.example.org:443"
        val g0 = start().apply { rememberPin(other, fp) }
        val secret = mirror.getString(g0.pinEntry(other)!!, null)!!
        mirror.edit(commit = true) {
            putString(g0.pinEntry(host)!!, secret)
            putString(DeviceTrust.USER_CA_SECRET, secret)
        }
        resealAsApp()
        val g = start()
        assertNull("Another server's pin does not count for this one", g.pin(host))
        assertFalse("A pin ciphertext does not switch on the user CAs", g.userCaAllowed())
        assertEquals(fp, g.pin(other))
    }

    @Test
    fun `plaintext is taken over once and deleted afterwards`() {
        mirror.edit(commit = true) {
            putBoolean(DeviceTrust.USER_CA_FROM_APPLIED, true)
            putBoolean(DeviceTrust.USER_CA, true)
            putString(DeviceTrust.PIN_PREFIX + host, fp)
        }
        resealAsApp()
        val g = start()
        assertEquals("The old pin still applies", fp, g.pin(host))
        assertTrue("The old switch still applies", g.userCaAllowed())
        assertEquals("plaintext is taken over once and deleted afterwards", emptyList<String>(), plaintextOnDisk())
        assertEquals(fp, start().pin(host))
    }

    @Test
    fun `plaintext placed later does not count and is deleted`() {
        start().rememberPin(host, fp)
        mirror.edit(commit = true) {
            putBoolean(DeviceTrust.USER_CA, true)
            putString(DeviceTrust.PIN_PREFIX + "boese.example.org:443", fp)
        }
        resealAsApp()
        val g = start()
        assertFalse("plaintext put there later does not count", g.userCaAllowed())
        assertNull(g.pin("boese.example.org:443"))
        assertEquals(fp, g.pin(host))
        assertEquals(emptyList<String>(), plaintextOnDisk())
    }

    @Test
    fun `without a key nothing stays in plaintext and nothing counts as allowed`() {
        val broken = TrustCipher { throw IOException("Keystore gerade nicht bereit") }
        mirror.edit(commit = true) {
            putBoolean(DeviceTrust.USER_CA_FROM_APPLIED, true)
            putBoolean(DeviceTrust.USER_CA, true)
        }
        val g = start(broken)
        assertFalse("Plaintext not taken over does not count", g.userCaAllowed())
        g.setUserCa(true)
        assertFalse("An „on“ that cannot be encrypted is not stored", g.userCaAllowed())
        g.rememberPin(host, fp)
        assertEquals("Confirmed, the pin applies until the process ends", fp, g.pin(host))
        assertEquals(
            "without a key nothing stays on disk in plaintext",
            listOf("${DeviceTrust.USER_CA}=true"),
            plaintextOnDisk()
        )
        assertFalse("Unsealed leftover plaintext is dropped once the seal key works", start().userCaAllowed())
        assertNull("The unsecured pin does not survive the restart", start().pin(host))
    }

    @Test
    fun `no entry names the server`() {
        start().apply {
            rememberPin(host, fp)
            rememberPin("$host#blatt", fp)
        }
        val names = mirror.all.keys
        assertTrue("Pins are stored: $names", names.count { it.startsWith(DeviceTrust.PIN_NAME_PREFIX) } == 2)
        assertFalse("A name reveals the server: $names", names.any { "example" in it || "443" in it })
    }

    @Test
    fun `a pin of an earlier version goes under a name without server and keeps applying`() {
        val g0 = start()
        g0.rememberPin(host, fp)
        val entry = g0.pinEntry(host)!!
        val secret = mirror.getString(entry, null)!!
        // This is how it lay in earlier versions: the same ciphertext, host and port in the name.
        mirror.edit(commit = true) {
            remove(entry)
            putString(DeviceTrust.PIN_SECRET_PREFIX + host, secret)
        }
        resealAsApp()
        val g = start()
        assertEquals(fp, g.pin(host))
        assertFalse("The old name is gone", mirror.contains(DeviceTrust.PIN_SECRET_PREFIX + host))
        assertEquals(secret, mirror.getString(entry, null))
    }

    /** Flip a bit in the ciphertext: the Base64 stays valid, the GCM tag does not. */
    private fun flip(b64: String): String {
        val raw = Base64.getDecoder().decode(b64)
        raw[raw.size - 1] = (raw[raw.size - 1].toInt() xor 1).toByte()
        return Base64.getEncoder().encodeToString(raw)
    }

    /**
     * The server clients rebuild their TLS context on the signal and clear the
     * connection pool (client/ServerClient); without it the sign-in would run via an already
     * open connection, and the fingerprint from the code would never be checked.
     */
    @Test
    fun `a pin from the code applies only via a new connection`() {
        val g = start()
        var newValue = 0
        g.onUserCaSwitch { newValue++ }
        g.holdBefore(host, fp)
        assertEquals(1, newValue)
        assertTrue(g.fromCode(host))
        assertEquals(fp, g.pin(host))
        g.rememberPin(host, fp)
        assertFalse("Remembered, it no longer counts as a pin from the code", g.fromCode(host))
    }
}
