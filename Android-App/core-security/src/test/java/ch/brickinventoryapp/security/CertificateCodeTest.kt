package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.CertificateUnresolved
import ch.brickinventoryapp.model.trust.CodeCheck
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.Base64

/**
 * The certificate code from the web app (`brickinventory-cert:v1:spki-sha256:<hex>`): parsed
 * strictly, compared over all 32 bytes.
 *
 * Counter-checks:
 *   (a) check() compares only the last 12 bytes → red “a code that differs only in the front
 *       does not fit” (certificate-code-only-end.patch)
 *   (b) parse() without the version check → red “a different version is refused as unknown”
 *       (certificate-code-any-version.patch)
 *   (c) parse() accepts fewer than 64 hex digits → red “a shortened code is not a code”
 *       (certificate-code-short.patch)
 *   (d) the sign-in code's leaf compared with `question.fingerprint` instead of `shownLeaf` → red
 *       “a sign-in code fits by the server's own key …” (run locally, seen red; pitest covers sameKey)
 *   (e) confirmByLeaf() without the PUBLIC_CHAIN check → red “a scanned server key answers only a publicly valid
 *       chain” (UNKNOWN_CA adopted; the same patch as LoginViewModelTest AM, seen red there)
 */
class CertificateCodeTest {

    private val bytes = ByteArray(32) { (it * 7 + 3).toByte() }
    private val fp = Base64.getEncoder().encodeToString(bytes)
    private val hex = bytes.joinToString("") { "%02x".format(it) }
    private val code = "brickinventory-cert:v1:spki-sha256:$hex"

    @Test
    fun `the code of the presented key fits`() {
        assertArrayEquals(bytes, CertificateCode.parse(code))
        assertEquals(CodeCheck.MATCHES, CertificateCode.check(code, fp))
    }

    @Test
    fun `upper case, colons and spaces between the pairs change nothing`() {
        val colons = bytes.joinToString(":") { "%02X".format(it) }
        assertEquals(CodeCheck.MATCHES, CertificateCode.check("brickinventory-cert:v1:spki-sha256:$colons", fp))
        assertEquals(CodeCheck.MATCHES, CertificateCode.check(code.uppercase(), fp))
        val spaced = bytes.joinToString(" ") { "%02x".format(it) }
        assertEquals(CodeCheck.MATCHES, CertificateCode.check("  brickinventory-cert:v1:spki-sha256:$spaced\n", fp))
    }

    @Test
    fun `a code that differs only in the front does not fit`() {
        val front = bytes.copyOf().also { it[0] = (it[0] + 1).toByte() }
        val other = "brickinventory-cert:v1:spki-sha256:" + front.joinToString("") { "%02x".format(it) }
        assertEquals(CodeCheck.FITS_NOT, CertificateCode.check(other, fp))
        val back = bytes.copyOf().also { it[31] = (it[31] + 1).toByte() }
        assertEquals(
            CodeCheck.FITS_NOT,
            CertificateCode.check("brickinventory-cert:v1:spki-sha256:" + back.joinToString("") { "%02x".format(it) }, fp)
        )
    }

    @Test
    fun `a different prefix is not a code`() {
        assertEquals(CodeCheck.NOT_A_CODE, CertificateCode.check("brickinventory:v1:spki-sha256:$hex", fp))
        assertEquals(CodeCheck.NOT_A_CODE, CertificateCode.check(hex, fp))
        assertEquals(
            "the sign-in code is not a certificate code",
            CodeCheck.NOT_A_CODE,
            CertificateCode.check("""{"url":"https://nas:8443","token":"bim:abc","fp":"$fp"}""", fp)
        )
        assertEquals(CodeCheck.NOT_A_CODE, CertificateCode.check(null, fp))
    }

    @Test
    fun `a different version is refused as unknown`() {
        assertEquals(CodeCheck.UNKNOWN_VERSION, CertificateCode.check("brickinventory-cert:v2:spki-sha256:$hex", fp))
        assertEquals(CodeCheck.UNKNOWN_VERSION, CertificateCode.check("brickinventory-cert:v1:sha512:$hex", fp))
        assertEquals(CodeCheck.UNKNOWN_VERSION, CertificateCode.check("brickinventory-cert:v2", fp))
        assertNull(CertificateCode.parse("brickinventory-cert:v2:spki-sha256:$hex"))
    }

    @Test
    fun `a shortened code is not a code`() {
        val end = "brickinventory-cert:v1:spki-sha256:" + hex.takeLast(24)
        assertNull(CertificateCode.parse(end))
        assertEquals("the end alone would be the guessable short code", CodeCheck.NOT_A_CODE, CertificateCode.check(end, fp))
        assertEquals(CodeCheck.NOT_A_CODE, CertificateCode.check(code + "00", fp))
        assertEquals(CodeCheck.NOT_A_CODE, CertificateCode.check(code.dropLast(1) + "g", fp))
    }

    private val root = Base64.getEncoder().encodeToString(ByteArray(32) { (it * 11 + 5).toByte() })
    private fun signIn(leaf: String?) = """{"url":"https://nas:8443","token":"bim:abc"""" +
        (leaf?.let { ""","leaf":"$it"""" } ?: "") + "}"

    @Test
    fun `a sign-in code fits by the server's own key, never by the root`() {
        val first = CertificateUnresolved("nas:8443", root, CertificateUnresolved.Kind.FIRST_CONTACT, sheet = fp)
        assertEquals(CodeCheck.MATCHES, CertificateCode.check(signIn(fp), first))
        assertEquals(CodeCheck.FITS_NOT, CertificateCode.check(signIn(root), first))
        val back = bytes.copyOf().also { it[31] = (it[31] + 1).toByte() }
        assertEquals(CodeCheck.FITS_NOT, CertificateCode.check(signIn(Base64.getEncoder().encodeToString(back)), first))
        assertEquals(
            "16 bytes are not a key",
            CodeCheck.FITS_NOT,
            CertificateCode.check(signIn(Base64.getEncoder().encodeToString(bytes.copyOf(16))), first)
        )
        assertEquals(CodeCheck.FITS_NOT, CertificateCode.check(signIn("not base64!"), first))
        // A new key: the asked fingerprint is the server's key itself.
        val keyNew = CertificateUnresolved("nas:8443", fp, CertificateUnresolved.Kind.KEY_NEW, expected = root)
        assertEquals(CodeCheck.MATCHES, CertificateCode.check(signIn(fp), keyNew))
        val withoutLeaf = CertificateUnresolved("nas:8443", root, CertificateUnresolved.Kind.UNKNOWN_CA)
        assertEquals("a question without a server key fits nothing", CodeCheck.FITS_NOT, CertificateCode.check(signIn(fp), withoutLeaf))
    }

    @Test
    fun `a sign-in code without the server's key or without a token says so`() {
        val first = CertificateUnresolved("nas:8443", root, CertificateUnresolved.Kind.FIRST_CONTACT, sheet = fp)
        assertEquals(CodeCheck.WITHOUT_LEAF, CertificateCode.check(signIn(null), first))
        assertEquals(CodeCheck.WITHOUT_LEAF, CertificateCode.check("""{"url":"u","token":"bim:a","leaf":32}""", first))
        assertEquals(CodeCheck.NOT_A_CODE, CertificateCode.check("""{"url":"u","token":"x","leaf":"$fp"}""", first))
        assertEquals(CodeCheck.NOT_A_CODE, CertificateCode.check("""{"leaf":"$fp"}""", first))
        assertEquals(CodeCheck.NOT_A_CODE, CertificateCode.check("{not json", first))
        assertEquals(
            "the certificate code still compares with the question's fingerprint",
            CodeCheck.MATCHES,
            CertificateCode.check(
                "brickinventory-cert:v1:spki-sha256:" +
                    Base64.getDecoder().decode(root).joinToString("") { "%02x".format(it) },
                first
            )
        )
    }

    @Test
    fun `a scanned server key answers only a publicly valid chain`() {
        for (kind in CertificateUnresolved.Kind.entries) {
            val pins = mutableMapOf<String, String>()
            val store = object : PinStore {
                override fun pin(key: String) = pins[key]
                override fun rememberPin(key: String, fingerprint: String) { pins[key] = fingerprint }
            }
            val question = CertificateQuestion()
            val leaf = if (kind == CertificateUnresolved.Kind.KEY_NEW) fp else null
            question.report(CertificateUnresolved("h:443", if (leaf != null) fp else ROOT, kind, sheet = fp.takeIf { leaf == null }))
            val public = kind == CertificateUnresolved.Kind.FIRST_CONTACT || kind == CertificateUnresolved.Kind.KEY_NEW
            val verdict = question.confirmByLeaf(store, fp)
            assertEquals("$kind", if (public) CodeCheck.MATCHES else CodeCheck.FITS_NOT, verdict)
            assertEquals("$kind: pinned only under a public chain", public, pins.isNotEmpty())
            assertEquals("$kind: an unanswered question stays open", public, question.open.value == null)
        }
    }

    private companion object {
        val ROOT: String = Base64.getEncoder().encodeToString(ByteArray(32) { 1 })
    }
}
