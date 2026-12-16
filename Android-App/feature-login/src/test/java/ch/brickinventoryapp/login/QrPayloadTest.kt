package ch.brickinventoryapp.login

import ch.brickinventoryapp.login.ui.QrLoginPayload
import ch.brickinventoryapp.login.ui.parseQrPayload
import ch.brickinventoryapp.network.util.NetworkAddressRules
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.Base64

/**
 * What a sign-in QR code carries: the keys the server must show (`fp`, `leaf`) come along, an unreadable
 * one makes the whole code invalid, and fields of a newer web app are ignored. The pin check itself is
 * core-security's (CertificatePinTest there).
 *
 * Counter-checks (moved from CertificatePinTest, seen red there):
 *   E  parseQrPayload() takes an unreadable fp → red “a QR code with an unreadable fingerprint does not apply”
 *   AJ parseQrPayload() takes an unreadable leaf → red “a QR code with an unreadable server key does not apply”
 *   AK parseQrPayload() with `obj.keys()` checked against a fixed list (unknown fields rejected)
 *      → red “a QR code from a newer web app still reads …”
 */
class QrPayloadTest {

    private val fp = Base64.getEncoder().encodeToString(ByteArray(32) { it.toByte() })
    private val leaf = Base64.getEncoder().encodeToString(ByteArray(32) { (it + 100).toByte() })

    private fun parse(raw: String) = parseQrPayload(raw, NetworkAddressRules)

    @Test
    fun `a QR code carries the fingerprint along`() {
        assertEquals(fp, parse("""{"url":"https://nas:8443","token":"bim:abc","fp":"$fp"}""")!!.fingerprint)
        assertNull(parse("""{"url":"https://nas:8443","token":"bim:abc"}""")!!.fingerprint)
    }

    @Test
    fun `a QR code carries the server key along`() {
        val p = parse("""{"url":"https://nas:8443","token":"bim:abc","fp":"$fp","leaf":"$leaf"}""")!!
        assertEquals(leaf, p.leaf)
        assertEquals(fp, p.fingerprint)
        assertNull(parse("""{"url":"https://nas:8443","token":"bim:abc"}""")!!.leaf)
    }

    @Test
    fun `a QR code from a newer web app still reads, unknown fields are ignored`() {
        val p = parse("""{"url":"https://nas:8443","token":"bim:abc","leaf":"$leaf","v":2,"later":{"x":1}}""")
        assertEquals(QrLoginPayload("https://nas:8443", "bim:abc", null, leaf), p)
    }

    @Test
    fun `a QR code with an unreadable server key does not apply`() {
        assertNull(parse("""{"url":"https://nas:8443","token":"bim:abc","leaf":"kurz"}"""))
        assertNull("A server key over http yields nothing", parse("""{"url":"http://nas:3000","token":"bim:abc","leaf":"$leaf"}"""))
    }

    @Test
    fun `a QR code with an unreadable fingerprint does not apply`() {
        assertNull(parse("""{"url":"https://nas:8443","token":"bim:abc","fp":"kurz"}"""))
        assertNull("A pin over http yields nothing", parse("""{"url":"http://nas:3000","token":"bim:abc","fp":"$fp"}"""))
        assertNull(parse("""{"url":"https://nas","token":"fremd"}"""))
    }
}
