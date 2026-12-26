package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.CertificateUnresolved.Kind
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Every combination of the trust decision's inputs against a rule list written independently of the code:
 * pin (none, private, other private, public) × chain (kind, anchor) × fitsPin × fromCode × code leaf × leaf pin ×
 * announced leaves, and the same for the hostless path. [TrustDecisionMatrixTest] names the notable rows;
 * this one leaves no row out, so pitest finds no mutant in TrustDecision.kt that a combination does not reveal.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   E  in decideWithoutHost() `sameOperator(pin, anchor)` dropped → red “every hostless combination …”
 *
 * Counter-checks (measured 25.12.2026):
 *   G  the changed root's question without public = chain.public → red “every combination …” (the server would
 *      never be asked for its proof)
 *
 * Counter-checks (planned, verify in test phase):
 *   A  in decideTrust() `f.leaf != f.codeLeaf` turned into `==` → red “every combination …” (code leaf rows)
 *   B  in carries() `chain.viaUserCa &&` dropped → red “every combination …” (UNKNOWN_ANCHORED, private pin)
 *   C  in carries() `chain.public &&` dropped → red “every combination …” (USER_CA_ROOT, public pin)
 *   D  in leafUnderPublicPin() the announced branch removed → red “every combination …” (announced rows)
 *   F  in ChainState.kindWithoutPin `viaUserCa ->` branch removed → red “every combination …” (no pin, user CA)
 */
class TrustDecisionTableTest {

    private enum class Pin(val value: String?, val public: Boolean) {
        NONE(null, false),
        PRIVATE(OWN_CA, false),
        PRIVATE_OTHER(OTHER_CA, false),
        PUBLIC(ROOT, true),
    }

    /** Each chain with the question kind a first contact gets for it. */
    private enum class Chain(val state: ChainState, val firstKind: Kind) {
        PUBLIC_ROOT(ChainState(public = true, viaUserCa = false, fingerprint = ROOT, anchored = true), Kind.FIRST_CONTACT),
        PUBLIC_FAMILY(ChainState(true, false, FAMILY_ROOT, true), Kind.FIRST_CONTACT),
        PUBLIC_OTHER(ChainState(true, false, OTHER_ROOT, true), Kind.FIRST_CONTACT),
        USER_CA(ChainState(false, true, OWN_CA, true), Kind.USER_CA),
        USER_CA_NO_ANCHOR(ChainState(false, true, OWN_CA, false), Kind.USER_CA),
        USER_CA_ROOT(ChainState(false, true, ROOT, true), Kind.USER_CA),
        UNKNOWN(ChainState(false, false, OWN_CA, false), Kind.UNKNOWN_CA),
        UNKNOWN_ANCHORED(ChainState(false, false, OWN_CA, true), Kind.UNKNOWN_CA),
    }

    private class Case(
        val pinCase: Pin,
        val chainCase: Chain,
        val fits: Boolean,
        override val fromCode: Boolean,
        override val codeLeaf: String?,
        val knownLeaf: String?,
        val announced: Set<String>,
    ) : TrustFacts {
        override val key = KEY
        override val leaf = LEAF
        override val pin = pinCase.value
        override val publicPin = pinCase.public
        override fun fitsPin() = fits
        override fun chain() = chainCase.state
        override fun leafPin() = knownLeaf
        override fun announcedLeaves() = announced
        override fun sameOperator(a: String, b: String) = family(a, b)
        override fun toString() =
            "$pinCase/$chainCase fits=$fits code=$fromCode codeLeaf=$codeLeaf leafPin=$knownLeaf announced=$announced"
    }

    private sealed interface Outcome {
        data class Ask(val kind: Kind, val fingerprint: String, val expected: String?, val sheet: String?, val public: Boolean) : Outcome
        data class Recording(val leaf: String) : Outcome
        data object Trusted : Outcome
        data object SystemOnly : Outcome
        data object Refused : Outcome
    }

    private fun TrustDecision.outcome(): Outcome = when (this) {
        is TrustDecision.Ask -> Outcome.Ask(question.kind, question.fingerprint, question.expected, question.sheet, question.publicChain)
        is TrustDecision.TrustedRecordingLeaf -> Outcome.Recording(leaf)
        TrustDecision.Trusted -> Outcome.Trusted
        TrustDecision.SystemOnly -> Outcome.SystemOnly
        TrustDecision.Refused -> Outcome.Refused
    }

    /** The rules as the threat model states them, one after the other. */
    private fun rule(c: Case): Outcome {
        val chain = c.chainCase.state
        if (c.codeLeaf != null && c.codeLeaf != LEAF) return Outcome.Ask(Kind.CODE_MISMATCH, LEAF, c.codeLeaf, null, false)
        val pin = c.pinCase.value ?: return Outcome.Ask(c.chainCase.firstKind, chain.fingerprint, null, LEAF, chain.public)
        val deviation = Outcome.Ask(if (c.fromCode) Kind.CODE_MISMATCH else Kind.CHANGED, chain.fingerprint, pin, LEAF, chain.public)
        if (!c.pinCase.public) {
            val userCaAnchor = c.chainCase == Chain.USER_CA && chain.fingerprint == pin
            return if (c.fits || userCaAnchor) Outcome.Trusted else deviation
        }
        val rootCarries = c.chainCase == Chain.PUBLIC_ROOT || c.chainCase == Chain.PUBLIC_FAMILY && !c.fromCode
        return when {
            !rootCarries -> deviation
            c.knownLeaf == LEAF -> Outcome.Trusted
            c.knownLeaf == null || c.fromCode -> Outcome.Recording(LEAF)
            LEAF in c.announced -> Outcome.Recording(LEAF)
            else -> Outcome.Ask(Kind.KEY_NEW, LEAF, c.knownLeaf, null, true)
        }
    }

    @Test
    fun `every combination follows the rules`() {
        var rows = 0
        for (pin in Pin.entries) for (chain in Chain.entries) for (fits in BOOLEANS) for (fromCode in BOOLEANS) {
            rows += checkLeafAxes(pin, chain, fits, fromCode)
        }
        assertEquals(4 * 8 * 2 * 2 * 3 * 3 * 3, rows)
    }

    /** The three leaf axes under one pin, chain, fit and origin; returns the rows checked. */
    private fun checkLeafAxes(pin: Pin, chain: Chain, fits: Boolean, fromCode: Boolean): Int {
        var rows = 0
        for (codeLeaf in LEAVES) for (knownLeaf in LEAVES) for (announced in ANNOUNCED) {
            val c = Case(pin, chain, fits, fromCode, codeLeaf, knownLeaf, announced)
            assertEquals(c.toString(), rule(c), decideTrust(c).outcome())
            rows++
        }
        return rows
    }

    @Test
    fun `every hostless combination follows the rules`() {
        var rows = 0
        for (pin in Pin.entries) for (fits in BOOLEANS) for (root in listOf(ROOT, FAMILY_ROOT, OTHER_ROOT)) {
            rows += checkHostlessLeafAxes(pin, fits, root)
        }
        assertEquals(4 * 2 * 3 * 2 * 3 * 3, rows)
    }

    private fun checkHostlessLeafAxes(pin: Pin, fits: Boolean, root: String): Int {
        var rows = 0
        for (leaf in listOf(LEAF, null)) for (knownLeaf in LEAVES) for (announced in ANNOUNCED) {
            val h = Hostless(pin, fits, root, leaf, knownLeaf, announced)
            assertEquals(h.toString(), hostlessRule(h), decideWithoutHost(h).outcome())
            rows++
        }
        return rows
    }

    private fun hostlessRule(h: Hostless): Outcome {
        val rootOk = h.anchor == ROOT || h.anchor == FAMILY_ROOT
        val leafOk = h.knownLeaf == null || h.leaf == h.knownLeaf || h.leaf != null && h.leaf in h.announced
        return when {
            h.pinCase == Pin.NONE -> Outcome.SystemOnly
            !h.pinCase.public -> if (h.fits) Outcome.Trusted else Outcome.Refused
            rootOk && leafOk -> Outcome.Trusted
            else -> Outcome.Refused
        }
    }

    private class Hostless(
        val pinCase: Pin,
        val fits: Boolean,
        val anchor: String,
        override val leaf: String?,
        val knownLeaf: String?,
        val announced: Set<String>,
    ) : HostlessFacts {
        override val pin = pinCase.value
        override val publicPin = pinCase.public
        override fun fitsPin() = fits
        override fun root() = anchor
        override fun leafPin() = knownLeaf
        override fun announcedLeaves() = announced
        override fun sameOperator(a: String, b: String) = family(a, b)
        override fun toString() = "$pinCase fits=$fits root=$anchor leaf=$leaf leafPin=$knownLeaf announced=$announced"
    }

    private companion object {
        const val KEY = "server.example:443"
        const val ROOT = "root-x1"
        const val FAMILY_ROOT = "root-x2"
        const val OTHER_ROOT = "other-operator"
        const val OWN_CA = "own-ca"
        const val OTHER_CA = "other-ca"
        const val LEAF = "leaf"
        const val OLD_LEAF = "old-leaf"
        const val OTHER_LEAF = "other-leaf"

        val BOOLEANS = listOf(false, true)
        val LEAVES = listOf(null, LEAF, OLD_LEAF)
        val ANNOUNCED = listOf(emptySet(), setOf(LEAF), setOf(OTHER_LEAF))

        fun family(a: String, b: String) = setOf(a, b) == setOf(ROOT, FAMILY_ROOT)
    }
}
