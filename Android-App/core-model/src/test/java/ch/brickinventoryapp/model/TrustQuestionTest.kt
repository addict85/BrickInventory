package ch.brickinventoryapp.model

import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.trust.CertificateUnresolved
import ch.brickinventoryapp.model.trust.CertificateUnresolved.Kind
import ch.brickinventoryapp.model.trust.fingerprintReadable
import ch.brickinventoryapp.model.trust.fingerprintStart
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.Base64

/**
 * What the certificate dialog asks and stores, and which failures a second attempt may cure.
 *
 * Counter-checks (each alone, this test red on the named assertion):
 *   transcriptNeeded true for CODE_MISMATCH → "a deviation from a scanned code is never confirmed";
 *   A  (25.12.2026) provable without publicChain → red “the server may answer only for a publicly valid chain”
 *   B  (25.12.2026) sameAs() without the leaf → red “the same question is the same chain …”
 *   storeKey without sheetPinKey for KEY_NEW → "a new leaf key goes to the second pin";
 *   fingerprintStart with take(47) → "the dialog shows only the first 8 hex characters";
 *   Outcome.Failure.transient true for Cancelled → "a broken stream is not retried".
 */
class TrustQuestionTest {
    private val fp = Base64.getEncoder().encodeToString(ByteArray(32) { it.toByte() })

    @Test
    fun `only a question from a second source needs a transcript`() {
        val needs = Kind.entries.associateWith { CertificateUnresolved("https://h", fp, it).transcriptNeeded }
        assertEquals("a deviation from a scanned code is never confirmed", false, needs[Kind.CODE_MISMATCH])
        assertEquals("nor one the server's own proof contradicts", false, needs[Kind.PROOF_MISMATCH])
        assertEquals(Kind.entries - Kind.CODE_MISMATCH - Kind.PROOF_MISMATCH, needs.filterValues { it }.keys.toList())
    }

    @Test
    fun `the server may answer only for a publicly valid chain`() {
        fun provable(public: Boolean) =
            Kind.entries.filter { CertificateUnresolved("h:443", fp, it, publicChain = public).provable }
        assertEquals(listOf(Kind.FIRST_CONTACT, Kind.CHANGED, Kind.KEY_NEW), provable(public = true))
        assertEquals("an unknown chain is compared by a human", emptyList<Kind>(), provable(public = false))
    }

    @Test
    fun `the same question is the same chain, not only the same server`() {
        fun ask(key: String = "h:443", print: String = fp, kind: Kind = Kind.CHANGED, sheet: String? = "leaf") =
            CertificateUnresolved(key, print, kind, sheet = sheet)
        assertEquals(true, ask().sameAs(ask()))
        for (other in listOf(ask(key = "h:444"), ask(print = "x"), ask(kind = Kind.FIRST_CONTACT), ask(sheet = "other"))) {
            assertEquals(other.message, false, ask().sameAs(other))
        }
    }

    @Test
    fun `a new leaf key goes to the second pin, everything else to the server's`() {
        val renewed = CertificateUnresolved("https://h", fp, Kind.KEY_NEW, expected = "old", sheet = "leaf")
        assertEquals("a new leaf key goes to the second pin", "https://h#blatt", renewed.storeKey)
        assertEquals(fp, renewed.shownLeaf)
        val changed = CertificateUnresolved("https://h", fp, Kind.CHANGED, expected = "old", sheet = "leaf")
        assertEquals("https://h", changed.storeKey)
        assertEquals("leaf", changed.shownLeaf)
    }

    @Test
    fun `the fingerprint reads as the web app shows it`() {
        assertEquals("00:01:02", fingerprintReadable(fp).take(8))
        assertEquals("the dialog shows only the first 8 hex characters", "00:01:02:03 …", fingerprintStart(fp))
        assertEquals("not Base64 stays as it is", "kein-schluessel!", fingerprintReadable("kein-schluessel!"))
    }

    @Test
    fun `only an unreachable server is worth a second attempt`() {
        val failures = listOf(
            Outcome.Failure.Network(), Outcome.Failure.Timeout, Outcome.Failure.Cancelled, Outcome.Failure.EmptyResponse(),
            Outcome.Failure.Rejected(), Outcome.Failure.Server(500), Outcome.Failure.Refusal(), Outcome.Failure.Plaintext,
            Outcome.Failure.Unknown(),
        )
        assertEquals(
            "a broken stream is not retried",
            listOf(Outcome.Failure.Network(), Outcome.Failure.Timeout),
            failures.filter { it.transient }
        )
    }
}
