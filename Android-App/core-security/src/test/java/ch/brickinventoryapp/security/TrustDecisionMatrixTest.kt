package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.CertificateUnresolved.Kind
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The trust decision for the own server as a table: chain kind × pin state × code × leaf pin. The real TLS paths
 * stay in [CertificatePinTest]; this pins every row of the pure decision, including the rare ones.
 *
 * Counter-checks:
 *   A  in decideTrust() the code-leaf comparison moved behind the pin check → red “a code's leaf beats a fitting pin”
 *   B  `!f.fromCode &&` dropped from the family switch in carries() → red “public pin from code, family root”
 *   C  `chain.anchored &&` dropped for a user-CA pin → red “private pin via user CA, no anchor”
 *   D  in leafUnderPublicPin() `|| f.fromCode` dropped → red “public pin from code, new leaf”
 *   E  `!f.publicPin &&` dropped before fitsPin() → red “public pin carried in the chain, system rejects”
 *   F  in decideWithoutHost() `&& leafFits` dropped → red “hostless, public pin, other leaf”
 *
 * Counter-checks (planned, verify in test phase):
 *   G  the announced-leaf branch in leafUnderPublicPin() removed → red “public pin, new leaf announced”
 *   H  that branch made unconditional (`else -> TrustedRecordingLeaf`) → red “public pin, new leaf”
 *   I  the announced check in decideWithoutHost() removed → red “hostless, public pin, announced leaf”
 */
class TrustDecisionMatrixTest {

    private enum class Chain(val state: ChainState) {
        PUBLIC_ROOT(ChainState(public = true, viaUserCa = false, fingerprint = ROOT, anchored = true)),
        PUBLIC_FAMILY(ChainState(public = true, viaUserCa = false, fingerprint = FAMILY_ROOT, anchored = true)),
        PUBLIC_OTHER(ChainState(public = true, viaUserCa = false, fingerprint = OTHER_ROOT, anchored = true)),
        USER_CA(ChainState(public = false, viaUserCa = true, fingerprint = OWN_CA, anchored = true)),
        USER_CA_NO_ANCHOR(ChainState(public = false, viaUserCa = true, fingerprint = OWN_CA, anchored = false)),
        UNKNOWN(ChainState(public = false, viaUserCa = false, fingerprint = OWN_CA, anchored = false)),
    }

    /** One handshake: the facts, and what must come out. */
    private data class Row(
        val name: String,
        val kind: Chain,
        override val pin: String? = null,
        val fits: Boolean = false,
        override val fromCode: Boolean = false,
        override val codeLeaf: String? = null,
        val knownLeaf: String? = null,
        val announced: Set<String> = emptySet(),
        val expected: Expect,
    ) : TrustFacts {
        override val key = KEY
        override val leaf = LEAF
        override val publicPin = pin == ROOT
        override fun fitsPin() = fits
        override fun chain() = kind.state
        override fun leafPin() = knownLeaf
        override fun announcedLeaves() = announced
        override fun sameOperator(a: String, b: String) = family(a, b)
    }

    /** [ch.brickinventoryapp.model.trust.CertificateUnresolved] has no equals, so a question compares by content. */
    private sealed interface Expect {
        data class Ask(val kind: Kind, val fingerprint: String, val expected: String?, val sheet: String?) : Expect
        data class Recording(val leaf: String) : Expect
        data class Other(val decision: TrustDecision) : Expect
    }

    private fun TrustDecision.expectForm(): Expect = when (this) {
        is TrustDecision.Ask -> Expect.Ask(question.kind, question.fingerprint, question.expected, question.sheet)
        is TrustDecision.TrustedRecordingLeaf -> Expect.Recording(leaf)
        else -> Expect.Other(this)
    }

    private val rows = listOf(
        // No pin: always a question, its kind from the chain.
        Row("no pin, public chain", Chain.PUBLIC_ROOT, expected = ask(Kind.FIRST_CONTACT, ROOT, sheet = LEAF)),
        Row("no pin, user CA", Chain.USER_CA, expected = ask(Kind.USER_CA, OWN_CA, sheet = LEAF)),
        Row("no pin, unknown CA", Chain.UNKNOWN, expected = ask(Kind.UNKNOWN_CA, OWN_CA, sheet = LEAF)),
        // Private pin: the PKIX path up to it, or a user CA anchored exactly there.
        Row("private pin fits", Chain.UNKNOWN, pin = OWN_CA, fits = true, expected = trusted),
        Row("private pin via user CA", Chain.USER_CA, pin = OWN_CA, expected = trusted),
        Row(
            "private pin via user CA, no anchor",
            Chain.USER_CA_NO_ANCHOR,
            pin = OWN_CA,
            expected = ask(Kind.CHANGED, OWN_CA, OWN_CA, LEAF),
        ),
        Row(
            "private pin, unknown chain",
            Chain.UNKNOWN,
            pin = OTHER_ROOT,
            expected = ask(Kind.CHANGED, OWN_CA, OTHER_ROOT, LEAF),
        ),
        Row(
            "private pin from code, does not fit",
            Chain.UNKNOWN,
            pin = OTHER_ROOT,
            fromCode = true,
            expected = ask(Kind.CODE_MISMATCH, OWN_CA, OTHER_ROOT, LEAF),
        ),
        // Public pin: the system check plus the leaf pin, never the PKIX shortcut.
        Row(
            "public pin carried in the chain, system rejects",
            Chain.UNKNOWN,
            pin = ROOT,
            fits = true,
            expected = ask(Kind.CHANGED, OWN_CA, ROOT, LEAF),
        ),
        Row("public pin, known leaf", Chain.PUBLIC_ROOT, pin = ROOT, knownLeaf = LEAF, expected = trusted),
        Row(
            "public pin, no leaf pin yet",
            Chain.PUBLIC_ROOT,
            pin = ROOT,
            expected = Expect.Recording(LEAF),
        ),
        Row(
            "public pin, new leaf",
            Chain.PUBLIC_ROOT,
            pin = ROOT,
            knownLeaf = OLD_LEAF,
            expected = ask(Kind.KEY_NEW, LEAF, OLD_LEAF),
        ),
        Row(
            "public pin from code, new leaf",
            Chain.PUBLIC_ROOT,
            pin = ROOT,
            fromCode = true,
            knownLeaf = OLD_LEAF,
            expected = Expect.Recording(LEAF),
        ),
        Row(
            "public pin, new leaf announced",
            Chain.PUBLIC_ROOT,
            pin = ROOT,
            knownLeaf = OLD_LEAF,
            announced = setOf(OTHER_LEAF, LEAF),
            expected = Expect.Recording(LEAF),
        ),
        Row(
            "public pin, another leaf announced",
            Chain.PUBLIC_ROOT,
            pin = ROOT,
            knownLeaf = OLD_LEAF,
            announced = setOf(OTHER_LEAF),
            expected = ask(Kind.KEY_NEW, LEAF, OLD_LEAF),
        ),
        Row(
            "announced leaf, but the chain left the operator",
            Chain.PUBLIC_OTHER,
            pin = ROOT,
            knownLeaf = OLD_LEAF,
            announced = setOf(LEAF),
            expected = ask(Kind.CHANGED, OTHER_ROOT, ROOT, LEAF),
        ),
        Row("public pin, family root", Chain.PUBLIC_FAMILY, pin = ROOT, knownLeaf = LEAF, expected = trusted),
        Row(
            "public pin from code, family root",
            Chain.PUBLIC_FAMILY,
            pin = ROOT,
            fromCode = true,
            knownLeaf = LEAF,
            expected = ask(Kind.CODE_MISMATCH, FAMILY_ROOT, ROOT, LEAF),
        ),
        Row(
            "public pin, other operator",
            Chain.PUBLIC_OTHER,
            pin = ROOT,
            knownLeaf = LEAF,
            expected = ask(Kind.CHANGED, OTHER_ROOT, ROOT, LEAF),
        ),
        Row(
            "public pin, user CA chain",
            Chain.USER_CA,
            pin = ROOT,
            knownLeaf = LEAF,
            expected = ask(Kind.CHANGED, OWN_CA, ROOT, LEAF),
        ),
        // A code's leaf comes before everything, even a fitting pin and a public chain.
        Row(
            "a code's leaf beats a fitting pin",
            Chain.PUBLIC_ROOT,
            pin = ROOT,
            codeLeaf = OLD_LEAF,
            knownLeaf = LEAF,
            expected = ask(Kind.CODE_MISMATCH, LEAF, OLD_LEAF),
        ),
        Row(
            "a code's leaf beats a missing pin",
            Chain.PUBLIC_ROOT,
            codeLeaf = OLD_LEAF,
            expected = ask(Kind.CODE_MISMATCH, LEAF, OLD_LEAF),
        ),
        Row(
            "a matching code leaf changes nothing",
            Chain.UNKNOWN,
            pin = OWN_CA,
            fits = true,
            codeLeaf = LEAF,
            expected = trusted,
        ),
    )

    @Test
    fun `every row of the decision table holds`() {
        for (row in rows) assertEquals(row.name, row.expected, decideTrust(row).expectForm())
    }

    @Test
    fun `without a host the own pin still has to be carried`() {
        fun hostless(
            pin: String?,
            fits: Boolean = false,
            root: String = ROOT,
            leafPin: String? = null,
            announced: Set<String> = emptySet(),
        ) = decideWithoutHost(
            object : HostlessFacts {
                override val pin = pin
                override val publicPin = pin == ROOT
                override val leaf = LEAF
                override fun fitsPin() = fits
                override fun root() = root
                override fun leafPin() = leafPin
                override fun announcedLeaves() = announced
                override fun sameOperator(a: String, b: String) = family(a, b)
            },
        )
        val table = listOf(
            Triple("hostless, no pin", hostless(null), TrustDecision.SystemOnly),
            Triple("hostless, private pin fits", hostless(OWN_CA, fits = true), TrustDecision.Trusted),
            Triple("hostless, private pin missing", hostless(OWN_CA), TrustDecision.Refused),
            Triple("hostless, public pin, same root", hostless(ROOT, leafPin = LEAF), TrustDecision.Trusted),
            Triple("hostless, public pin, family root", hostless(ROOT, root = FAMILY_ROOT), TrustDecision.Trusted),
            Triple("hostless, public pin, other operator", hostless(ROOT, root = OTHER_ROOT), TrustDecision.Refused),
            Triple("hostless, public pin, other leaf", hostless(ROOT, leafPin = OLD_LEAF), TrustDecision.Refused),
            Triple(
                "hostless, public pin, announced leaf",
                hostless(ROOT, leafPin = OLD_LEAF, announced = setOf(LEAF)),
                TrustDecision.Trusted,
            ),
        )
        for ((name, actual, expected) in table) assertEquals(name, expected, actual)
    }

    private companion object {
        const val KEY = "server.example:443"
        const val ROOT = "root-x1"
        const val FAMILY_ROOT = "root-x2"
        const val OTHER_ROOT = "other-operator"
        const val OWN_CA = "own-ca"
        const val LEAF = "leaf"
        const val OLD_LEAF = "old-leaf"
        const val OTHER_LEAF = "other-leaf"

        val trusted: Expect = Expect.Other(TrustDecision.Trusted)

        fun ask(kind: Kind, fingerprint: String, expected: String? = null, sheet: String? = null): Expect =
            Expect.Ask(kind, fingerprint, expected, sheet)

        fun family(a: String, b: String) = setOf(a, b) == setOf(ROOT, FAMILY_ROOT)
    }
}
