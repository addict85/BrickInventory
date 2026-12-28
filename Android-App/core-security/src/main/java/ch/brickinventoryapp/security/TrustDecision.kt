package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.CertificateUnresolved

/**
 * The outcome of one trust check for the own server. [PinTrust] gathers the facts and carries the decision out;
 * the decision itself is a pure function ([decideTrust], [decideWithoutHost]) so every path can be tested
 * as a table without certificates. Plain objects and classes, not data ones: generated equals and toString would
 * be mutants no decision depends on (pitest demands every mutant here killed).
 */
internal sealed interface TrustDecision {
    /** The chain is trusted as it is. */
    object Trusted : TrustDecision

    /** Trusted, and the leaf's key becomes the second pin (an install or job that knew only the root, or a code). */
    class TrustedRecordingLeaf(val leaf: String) : TrustDecision

    /** Not the own server (or no pin to compare without a host): only the system CAs decide. */
    object SystemOnly : TrustDecision

    /** Nothing goes out; a human decides via [question]. */
    class Ask(val question: CertificateUnresolved) : TrustDecision

    /** Nothing goes out and nobody can be asked (no host known to name in a question). */
    object Refused : TrustDecision
}

/** How a chain is valid: only with the system CAs, only via a user CA, or not at all; plus its anchor. */
internal class ChainState(
    val public: Boolean,
    val viaUserCa: Boolean,
    /** Fingerprint of the anchor from the trust store, else of the topmost sent certificate. */
    val fingerprint: String,
    /** The anchor was found in a trust store; a user-CA chain without one does not count. */
    val anchored: Boolean,
) {
    /** Without a pin, a question to the human: first contact, user CA, or unknown CA. */
    val kindWithoutPin: CertificateUnresolved.Kind get() = when {
        public -> CertificateUnresolved.Kind.FIRST_CONTACT
        viaUserCa -> CertificateUnresolved.Kind.USER_CA
        else -> CertificateUnresolved.Kind.UNKNOWN_CA
    }
}

/**
 * What [decideTrust] needs to know about one handshake with the own server. The costly facts (PKIX up to the pin,
 * running the system and user-CA checks) are functions, so they are only evaluated on the path that needs them.
 */
internal interface TrustFacts {
    /** `host:port`. */
    val key: String

    /** SPKI fingerprint of the leaf. */
    val leaf: String

    /** The leaf a just-scanned code names, or null. */
    val codeLeaf: String?

    /** The remembered (or held) root pin, or null. */
    val pin: String?

    /** The pin comes from a code just scanned, not yet remembered. */
    val fromCode: Boolean

    /** The pin is a system root: it may only count via the system check. */
    val publicPin: Boolean

    /** The chain carries the pin, validly signed below it (PKIX up to the pin). */
    fun matchesPin(): Boolean

    fun chain(): ChainState

    /** The remembered leaf pin (`host:port#blatt`), or null. */
    fun leafPin(): String?

    /** Leaf keys the server announced over a connection with the pinned leaf ([NextLeafAnnouncement]). */
    fun announcedLeaves(): Set<String>

    /** Two system roots of the same known operator ([CA_FAMILIES]). */
    fun sameOperator(a: String, b: String): Boolean
}

/**
 * The decision for the own server, in the order that keeps it fail-closed: a code's leaf first, then no pin asks,
 * a private pin passes only by the PKIX path up to it, a public pin only via the system check (and the CT the
 * platform enforces there, unproven on this path) plus the leaf pin. Everything else asks.
 */
internal fun decideTrust(f: TrustFacts): TrustDecision {
    if (f.codeLeaf != null && f.leaf != f.codeLeaf) {
        return ask(f.key, f.leaf, CertificateUnresolved.Kind.CODE_MISMATCH, expected = f.codeLeaf, leaf = null)
    }
    val pin = f.pin ?: return f.chain().let {
        ask(f.key, it.fingerprint, it.kindWithoutPin, expected = null, leaf = f.leaf, public = it.public)
    }
    if (!f.publicPin && f.matchesPin()) return TrustDecision.Trusted
    val chain = f.chain()
    if (!carries(f, chain, pin)) {
        val kind = if (f.fromCode) CertificateUnresolved.Kind.CODE_MISMATCH else CertificateUnresolved.Kind.CHANGED
        return ask(f.key, chain.fingerprint, kind, expected = pin, leaf = f.leaf, public = chain.public)
    }
    if (!f.publicPin) return TrustDecision.Trusted
    return leafUnderPublicPin(f)
}

/** A family's roots switch silently under a public pin; a code demands exactly its root, a user CA its anchor. */
private fun carries(f: TrustFacts, chain: ChainState, pin: String): Boolean =
    if (f.publicPin) {
        chain.public && (chain.fingerprint == pin || !f.fromCode && f.sameOperator(pin, chain.fingerprint))
    } else {
        chain.viaUserCa && chain.anchored && chain.fingerprint == pin
    }

/**
 * Under a public root any chain from that CA passes; only the leaf's key narrows it to this server. A new key
 * asks unless the server announced it while it still showed the pinned one: whoever briefly controls the DNS
 * gets a certificate from the CA, but cannot speak with the old key.
 */
private fun leafUnderPublicPin(f: TrustFacts): TrustDecision {
    val wanted = f.leafPin()
    return when {
        wanted == f.leaf -> TrustDecision.Trusted
        wanted == null || f.fromCode -> TrustDecision.TrustedRecordingLeaf(f.leaf)
        f.leaf in f.announcedLeaves() -> TrustDecision.TrustedRecordingLeaf(f.leaf)
        else -> ask(f.key, f.leaf, CertificateUnresolved.Kind.KEY_NEW, expected = wanted, leaf = null, public = true)
    }
}

/** What [decideWithoutHost] knows without a handshake session; as in [TrustFacts], the costly facts are functions. */
internal interface HostlessFacts {
    /** The remembered root pin of the own server, or null. */
    val pin: String?

    /** The pin is a system root; the caller has run the system check before deciding. */
    val publicPin: Boolean

    /** SPKI fingerprint of the leaf, null for an empty chain. */
    val leaf: String?

    /** The chain carries the pin, validly signed below it. */
    fun matchesPin(): Boolean

    /** The anchor the system check found, else the topmost sent certificate. */
    fun root(): String

    fun leafPin(): String?

    fun announcedLeaves(): Set<String>

    fun sameOperator(a: String, b: String): Boolean
}

/**
 * Without a host (no handshake session) it is unknown whether this is the own server. With an own pin the chain
 * must carry it all the same, or a system CA would do where the pin demands one authority.
 */
internal fun decideWithoutHost(f: HostlessFacts): TrustDecision {
    val pin = f.pin ?: return TrustDecision.SystemOnly
    if (!f.publicPin) return if (f.matchesPin()) TrustDecision.Trusted else TrustDecision.Refused
    val anchor = f.root()
    val wanted = f.leafPin()
    val leafMatches = wanted == null || f.leaf == wanted || f.leaf in f.announcedLeaves()
    return if ((anchor == pin || f.sameOperator(pin, anchor)) && leafMatches) TrustDecision.Trusted else TrustDecision.Refused
}

@Suppress("LongParameterList") // The fields of one question, named at every call.
private fun ask(
    key: String,
    fingerprint: String,
    kind: CertificateUnresolved.Kind,
    expected: String?,
    leaf: String?,
    public: Boolean = false,
): TrustDecision.Ask =
    TrustDecision.Ask(CertificateUnresolved(key, fingerprint, kind, expected = expected, leaf = leaf, publicChain = public))
