package ch.brickinventoryapp.app

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.app.ui.components.CertificateDialog
import ch.brickinventoryapp.app.ui.components.CodeScan
import ch.brickinventoryapp.app.ui.components.checkCode
import ch.brickinventoryapp.app.ui.components.closable
import ch.brickinventoryapp.app.ui.components.fingerprintBlocks
import ch.brickinventoryapp.app.ui.components.scanError
import ch.brickinventoryapp.model.trust.CertificateUnresolved
import ch.brickinventoryapp.model.trust.CodeCheck
import ch.brickinventoryapp.model.trust.Transcript
import ch.brickinventoryapp.model.trust.fingerprintReadable
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.util.Base64

/**
 * What the certificate dialog shows: where typing is required, the part to be typed
 * is not on the screen (only the beginning). Every question except a code deviation,
 * first contact and a new key under a public CA included, is typed. The explanations stay short
 * and the way without a QR code says what it does.
 *
 * Counter-checks (Robolectric, each measured red once):
 *   A   25.12.2026: the dialog that explains only for CODE_MISMATCH again → red “a key the server's own proof
 *       contradicts …” (it offers a field and a button)
 *   (a) in the dialog again `fingerprintReadable(question.fingerprint)` instead of the
 *       beginning → red “whoever types it sees no part that is to be typed”
 *       (patch certificate-shows-everything)
 *   (b) the trust button active without input for USER_CA → red “via a user CA …”
 *
 *   (c) CertificateDialog without the branch for CODE_MISMATCH → red “if the
 *       server deviates from the code …” (patch code-mismatch-in-dialog)
 *   (d) the field again with the whole sentence as label, without explanation below →
 *       red “the field carries a short label …” (patch certificate-sentence-as-label)
 *   (e) fingerprint field without groupTranscriptIn() (no blocks) → red “the transcript
 *       is grouped in blocks of four …”
 *   (f) in transcriptError() TOO_SHORT like DOES_NOT_MATCH → red “too short and wrongly …”
 *       (patch transcript-too-short-as-wrong)
 *   (g) schliessbar() with `dismissOnClickOutside = true` → red “tapping outside never closes
 *       the dialog …” (patch certificate-mismatch-discarded)
 *   (j) no field for KEY_NEW → red “a new server key is typed …”
 *       (patch key-new-dialog-without-field)
 *   (k) the trust button active without input on first contact → red “on first contact it is typed …”
 *       (trust button enabled without input; seen red)
 *   (l) the scan again only off a public CA (`codeScan.takeIf { !public }`) → red “on first contact
 *       the QR code comes first …” (run locally, seen red)
 *   (m) scanError() silent for DOES_NOT_MATCH → red “a scanned code that does not fit …”
 *       (patch certificate-scan-mismatch-silent)
 *   (n) the manual comparison open from the start despite a QR route → red “with a QR route the
 *       scan comes first …” (patch certificate-manual-open-with-qr)
 *   (o) a third sentence in a German explanation → red “every explanation has at most two
 *       sentences …” (patch certificate-text-three-sentences)
 *   (p) a failed scan leaves the manual comparison folded → red “a scanned code that does not fit …”
 *       (patch certificate-scan-error-folded)
 *   (q) cert_text_first_contact_type back to the former 162-character text → red “every explanation …”
 *   (r) cert_manual_compare back to „Ohne QR-Code“ / “Without QR code” → red “the way without a QR code
 *       names the fingerprint …”
 *   (s) 17.12.2026, to be seen red in the next run: FingerprintDisplay and DeviationDialog back to
 *       fingerprintReadable() (colon pairs) → red “a changed key shows the previously confirmed check code …”
 *   B   inputHelp() without its branch for CHANGED under a public CA → red “after a move to a public CA …”
 *   (u) the counter back to the plain number of typed characters → red “the whole fingerprint counts …” (64/32)
 *   (t) scanError() giving UNKNOWN_VERSION the sentence of NOT_A_CODE → red “every failed scan says its own
 *       reason …”
 *       and “if the server deviates from the code …”
 */
@RunWith(RobolectricTestRunner::class)
class CertificateDialogTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val ctx get() = compose.activity
    private val fp = Base64.getEncoder().encodeToString(ByteArray(32) { (it * 7 + 3).toByte() })
    private val hex = fingerprintReadable(fp)

    private fun show(
        kind: CertificateUnresolved.Kind,
        expected: String? = null,
        codeScan: CodeScan? = null,
        publicChain: Boolean = false,
        trustOn: (String?) -> Boolean = { false },
    ) {
        val question = CertificateUnresolved("nas:8443", fp, kind, expected, publicChain = publicChain)
        compose.setContent {
            BrickInventoryManagerTheme {
                CertificateDialog(
                    question,
                    userCaEnabled = false,
                    trustOn = trustOn,
                    onUserCa = {},
                    onCancel = {},
                    codeScan = codeScan
                )
            }
        }
        compose.waitForIdle()
    }

    private fun field() = compose.onNode(hasSetTextAction())

    private fun typed(): String =
        field().fetchSemanticsNode().config.getOrNull(SemanticsProperties.EditableText)?.text.orEmpty()

    /**
     * The web app shows the check code in blocks of four; the field groups the same way and
     * counts only hex characters, so copied colons or spaces do not count as typed.
     */
    @Test
    fun `the transcript is grouped in blocks of four with a character counter while typing`() {
        show(CertificateUnresolved.Kind.UNKNOWN_CA)
        assertEquals("the counter is shown before typing", 1, shown("0/32"))
        field().performTextInput("3fa2b")
        assertEquals("3FA2 B", typed())
        assertEquals(1, shown("5/32"))
        field().performTextInput("c")
        assertEquals("typing continues at the end, not before the last character", "3FA2 BC", typed())
        assertEquals(1, shown("6/32"))
    }

    @Test
    fun `the whole fingerprint counts as the full check code`() {
        show(CertificateUnresolved.Kind.UNKNOWN_CA) { Transcript.confirmed(it, fp) }
        field().performTextInput(hex)
        assertEquals("the field takes the long form too", 1, shown("32/32"))
        assertEquals(0, shown("64/32"))
    }

    /**
     * The server's check code belongs to its own certificate authority. After a move to a public one the web app
     * shows none any more, so the field has to name where the fingerprint stands: in the browser.
     */
    @Test
    fun `after a move to a public CA the field names the browser, not a check code that no longer exists`() {
        show(CertificateUnresolved.Kind.CHANGED, expected = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", publicChain = true)
        assertEquals(1, shown(ctx.getString(R.string.cert_first_contact_input)))
        assertEquals(0, shown(ctx.getString(R.string.cert_changed_input)))
    }

    @Test
    fun `too short and wrongly transcribed are different errors`() {
        val withoutPoints = hex.replace(":", "")
        show(CertificateUnresolved.Kind.UNKNOWN_CA) { Transcript.confirmed(it, fp) }
        val button = compose.onNodeWithText(ctx.getString(R.string.cert_trust))
        field().performTextInput(withoutPoints.takeLast(16))
        button.performClick()
        assertEquals(
            "16 characters are too short, not wrong",
            1,
            shown(ctx.getString(R.string.cert_input_too_short, 16, 32))
        )
        assertEquals(0, shown(ctx.getString(R.string.cert_input_wrong)))

        field().performTextClearance()
        field().performTextInput("0".repeat(32))
        button.performClick()
        assertEquals(1, shown(ctx.getString(R.string.cert_input_wrong)))

        field().performTextClearance()
        field().performTextInput(withoutPoints.takeLast(32))
        button.performClick()
        assertEquals("accepted: no error any more", 0, shown(ctx.getString(R.string.cert_input_wrong)))
        assertEquals(0, shown(ctx.getString(R.string.cert_input_too_short, 32, 32)))
    }

    /** A tap outside discarded the half-typed input; Back applies only as long as nothing is typed. */
    @Test
    fun `tapping outside never closes the dialog, back only without input`() {
        assertFalse(closable("").dismissOnClickOutside)
        assertTrue(closable("").dismissOnBackPress)
        assertFalse(closable("3F:A2").dismissOnClickOutside)
        assertFalse(closable("3F:A2").dismissOnBackPress)
    }

    private fun shown(text: String) = compose.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().size

    @Test
    fun `whoever types it sees no part that is to be typed`() {
        show(CertificateUnresolved.Kind.CHANGED, expected = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
        assertEquals("the last 32 characters are shown", 0, shown(hex.takeLast(47)))
        assertEquals("the beginning is missing", 1, shown(hex.take(11)))
    }

    @Test
    fun `a changed key shows the previously confirmed check code in blocks of four`() {
        val before = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
        show(CertificateUnresolved.Kind.CHANGED, expected = before)
        assertEquals("0000 0000 0000 0000 0000 0000 0000 0000", checkCode(before))
        assertEquals("the previous check code as the web app showed it", 1, shown(checkCode(before)))
    }

    @Test
    fun `without a known CA only the beginning is shown`() {
        show(CertificateUnresolved.Kind.UNKNOWN_CA)
        assertEquals(0, shown(hex.takeLast(47)))
        assertEquals(1, shown(hex.take(11)))
    }

    @Test
    fun `if the server deviates from the code there is nothing to confirm`() {
        val aloud = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
        show(CertificateUnresolved.Kind.CODE_MISMATCH, expected = aloud)
        compose.onNodeWithText(ctx.getString(R.string.cert_title_code_mismatch)).assertExists()
        assertEquals("the server's value is shown in full, in blocks of four", 1, shown(fingerprintBlocks(fp)))
        assertEquals("the code's value is shown in full, in blocks of four", 1, shown(fingerprintBlocks(aloud)))
        assertEquals("no button to trust", 0, shown(ctx.getString(R.string.cert_trust)))
        assertEquals(
            "no field to type it in",
            0,
            compose.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().size
        )
    }

    @Test
    fun `a key the server's own proof contradicts cannot be confirmed either`() {
        val proven = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
        show(CertificateUnresolved.Kind.PROOF_MISMATCH, expected = proven)
        compose.onNodeWithText(ctx.getString(R.string.cert_title_proof_mismatch)).assertExists()
        assertEquals("both keys are shown", 2, shown(fingerprintBlocks(fp)) + shown(fingerprintBlocks(proven)))
        assertEquals("the proven key is not called one from a code", 1, shown(ctx.getString(R.string.cert_proven_key)))
        assertEquals("no button to trust", 0, shown(ctx.getString(R.string.cert_trust)))
        assertEquals("no field to type it in", 0, compose.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().size)
    }

    @Test
    fun `the field carries a short label, the instructions are below it`() {
        show(CertificateUnresolved.Kind.CHANGED, expected = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
        val field = compose.onNode(hasSetTextAction()).fetchSemanticsNode()
        val texts = field.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text }
        assertTrue("no short label: $texts", ctx.getString(R.string.cert_input_label) in texts)
        assertTrue("the instructions are missing: $texts", ctx.getString(R.string.cert_changed_input) in texts)
    }

    @Test
    fun `via a user CA a tap is not enough, the input is blind`() {
        show(CertificateUnresolved.Kind.USER_CA)
        assertEquals(0, shown(hex.takeLast(47)))
        compose.onNodeWithText(ctx.getString(R.string.cert_trust)).assertIsNotEnabled()
        compose.onNode(hasSetTextAction()).performTextInput(hex.takeLast(47))
        compose.onNodeWithText(ctx.getString(R.string.cert_trust)).assertIsEnabled()
    }

    @Test
    fun `a new server key is typed, only the beginning is shown`() {
        var accepted: String? = null
        show(CertificateUnresolved.Kind.KEY_NEW, expected = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=") {
            accepted = it
            true
        }
        assertEquals("what is to be typed in is not shown", 0, shown(hex.takeLast(47)))
        compose.onNodeWithText(ctx.getString(R.string.cert_key_new_input)).assertExists()
        compose.onNodeWithText(ctx.getString(R.string.cert_trust_new)).assertIsNotEnabled()
        field().performTextInput(hex.replace(":", "").takeLast(32))
        compose.onNodeWithText(ctx.getString(R.string.cert_trust_new)).assertIsEnabled().performClick()
        assertEquals(hex.replace(":", "").takeLast(32), accepted?.replace(" ", ""))
    }

    /** Instead of the camera a button that delivers [payload]; [answer] stands for the comparison. */
    private fun fakeScan(payload: String, answer: CodeCheck, seen: MutableList<String>) =
        CodeScan(trust = {
            seen += it
            answer
        }) { onResult, _ ->
            TextButton(onClick = { onResult(payload) }) { Text("fake scan") }
        }

    @Test
    fun `a scanned code that does not fit says so and leaves the comparison by hand`() {
        val seen = mutableListOf<String>()
        show(
            CertificateUnresolved.Kind.CHANGED,
            expected = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
            codeScan = fakeScan("brickinventory-cert:v1:spki-sha256:00", CodeCheck.DOES_NOT_MATCH, seen)
        )
        assertEquals("the button replaces the old hint", 0, shown(ctx.getString(R.string.cert_changed_qr)))
        compose.onNodeWithText(ctx.getString(R.string.cert_scan_qr)).performClick()
        compose.onNodeWithText("fake scan").performClick()
        compose.waitForIdle()
        assertEquals(listOf("brickinventory-cert:v1:spki-sha256:00"), seen)
        assertEquals(1, shown(ctx.getString(R.string.cert_scan_mismatch)))
        assertEquals("the field for typing stays", 1, compose.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().size)
        compose.onNodeWithText(ctx.getString(R.string.cert_trust_new)).assertIsNotEnabled()
    }

    /** One main action instead of a screen of text: the scan on top, typing folded below it. */
    @Test
    fun `with a QR route the scan comes first, comparing by hand waits folded below it`() {
        show(
            CertificateUnresolved.Kind.UNKNOWN_CA,
            codeScan = fakeScan("brickinventory-cert:v1:spki-sha256:00", CodeCheck.MATCHES, mutableListOf())
        )
        val scan = compose.onNodeWithText(ctx.getString(R.string.cert_scan_qr)).fetchSemanticsNode().boundsInRoot
        val manual = compose.onNodeWithText(ctx.getString(R.string.cert_manual_compare))
        assertTrue("the scan does not stand above the manual comparison", scan.bottom <= manual.fetchSemanticsNode().boundsInRoot.top)
        assertEquals("no field before choosing to compare", 0, compose.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().size)
        assertEquals("no trust button without a way to trust", 0, shown(ctx.getString(R.string.cert_trust)))
        manual.performClick()
        compose.waitForIdle()
        assertEquals(1, compose.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().size)
        compose.onNodeWithText(ctx.getString(R.string.cert_trust)).assertIsNotEnabled()
        assertEquals("the beginning only", 0, shown(hex.takeLast(47)))
    }

    /** Where to find the fingerprint is said once, below the field; the explanation stays short. */
    @Test
    fun `every explanation has at most two sentences in both languages`() {
        val texts = listOf(
            R.string.cert_text_first_contact_type,
            R.string.cert_text_unknown,
            R.string.cert_text_user_ca,
            R.string.cert_text_changed,
            R.string.cert_text_key_new
        )
        for (language in listOf("de-rCH", "en-rGB")) {
            RuntimeEnvironment.setQualifiers(language)
            val r = ApplicationProvider.getApplicationContext<Context>()
            for (id in texts) {
                val text = r.getString(id, "nas")
                val sentences = text.trim().split(Regex("""(?<=[.!?])\s+(?=\p{Lu}|%|\d)""")).size
                assertTrue("$language: „$text“ has $sentences sentences", sentences <= 2)
                assertFalse("$language: „$text“ repeats the instructions", '\n' in text)
                assertTrue("$language: „$text“ is longer than about three dialog lines", text.length <= MAX_EXPLANATION)
            }
        }
    }

    /** Whoever has no QR code at hand must recognise the other way by its name. */
    @Test
    fun `the way without a QR code names the fingerprint in both languages`() {
        for ((language, word) in listOf("de-rCH" to "Fingerabdruck", "en-rGB" to "fingerprint")) {
            RuntimeEnvironment.setQualifiers(language)
            val label = ApplicationProvider.getApplicationContext<Context>().getString(R.string.cert_manual_compare)
            assertTrue("$language: „$label“", label.contains(word, ignoreCase = true))
        }
    }

    /** The sign-in code names the server's key under a public CA too: scanning it is the main path. */
    @Test
    fun `on first contact the QR code comes first, typing waits folded below it`() {
        val seen = mutableListOf<String>()
        val code = """{"url":"https://nas:8443","token":"bim:x","leaf":"$fp"}"""
        show(CertificateUnresolved.Kind.FIRST_CONTACT, codeScan = fakeScan(code, CodeCheck.MATCHES, seen))
        val scan = compose.onNodeWithText(ctx.getString(R.string.cert_scan_qr)).fetchSemanticsNode().boundsInRoot
        val manual = compose.onNodeWithText(ctx.getString(R.string.cert_manual_compare)).fetchSemanticsNode().boundsInRoot
        assertTrue("the scan stands above the way without a code", scan.bottom <= manual.top)
        assertEquals("no field before choosing to type", 0, compose.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().size)
        compose.onNodeWithText(ctx.getString(R.string.cert_scan_qr)).performClick()
        compose.onNodeWithText("fake scan").performClick()
        compose.waitForIdle()
        assertEquals("the scanned code goes to the comparison", listOf(code), seen)
    }

    /** On every API level: a misissued public chain would otherwise get through with a tap. */
    @Test
    fun `on first contact it is typed, a tap is not enough`() {
        var accepted: String? = null
        show(CertificateUnresolved.Kind.FIRST_CONTACT) {
            accepted = it
            true
        }
        compose.onNodeWithText(ctx.getString(R.string.cert_text_first_contact_type, "nas")).assertExists()
        assertEquals("what is to be typed in is not shown", 0, shown(hex.takeLast(47)))
        compose.onNodeWithText(ctx.getString(R.string.cert_first_contact_input)).assertExists()
        compose.onNodeWithText(ctx.getString(R.string.cert_trust)).assertIsNotEnabled()
        field().performTextInput(hex.replace(":", "").takeLast(32))
        compose.onNodeWithText(ctx.getString(R.string.cert_trust)).assertIsEnabled().performClick()
        assertEquals(hex.replace(":", "").takeLast(32), accepted?.replace(" ", ""))
    }

    @Test
    fun `every failed scan says its own reason, a match none`() {
        assertEquals(null, scanError(null))
        assertEquals(null, scanError(CodeCheck.MATCHES))
        val reasons = CodeCheck.entries.filter { it != CodeCheck.MATCHES }.map { scanError(it) }
        assertTrue("a failed scan without a sentence: $reasons", reasons.none { it == null })
        assertEquals("two findings share a sentence: $reasons", reasons.size, reasons.toSet().size)
    }
}

/** Characters of an explanation: about three lines of the dialog on a phone. */
private const val MAX_EXPLANATION = 150
