package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.CertificateUnresolved
import ch.brickinventoryapp.model.trust.leafPinKey
import java.net.Socket
import java.security.cert.CertPathValidator
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.PKIXParameters
import java.security.cert.TrustAnchor
import java.security.cert.X509Certificate
import java.time.LocalDate
import java.time.ZoneOffset
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLSession
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509ExtendedTrustManager

/**
 * Pinning for the own server: with a pin (QR `fp` or confirmed first contact) the chain must carry it unbroken,
 * then no known CA is needed; without one, trust is never silent. Other hosts get system CAs only ([foreignHosts]).
 */
// Own TrustManager: it checks the chain via PKIX up to the pin or via ChoiceTrust.
@Suppress("CustomX509TrustManager")
public class PinTrust(
    /** For the app's own server: [ChoiceTrust], i.e. on request with user CAs. */
    private val userCaTrust: X509ExtendedTrustManager,
    private val pins: PinStore,
    /** [pinKey] of the configured server, or null. */
    private val ownServer: () -> String?,
    private val question: CertificateQuestion,
    /**
     * For all other hosts: only system CAs. The switch for user CAs applies to the
     * app's own server; an image CDN should never accept a corporate or rogue CA.
     */
    private val foreignHosts: X509ExtendedTrustManager,
    /** Roots between which a public pin may silently switch ([CA_FAMILIES], empty once its review is due). */
    private val families: Map<String, String> = currentCaFamilies(),
    /** What a signed-in app asks the server before it asks the human; by default nothing. */
    private val confirmation: ServerConfirmation = ServerConfirmation { _, _ -> ServerAnswer.Unproven },
) : X509ExtendedTrustManager() {

    /** One proof at a time: connections that fail together wait for the first one's answer and decide anew. */
    private val proving = Any()

    private fun key(session: SSLSession?): String? =
        session?.peerHost?.let { "${it.lowercase()}:${session.peerPort}" }

    private fun check(certs: Array<X509Certificate>, host: String?, with: (X509ExtendedTrustManager) -> Unit) {
        if (host == null) return withoutHost(certs) { with(foreignHosts) }
        if (certs.isEmpty() || host != ownServer()) return with(foreignHosts)
        val decision = decideOwn(certs, host, with)
        if (decision is TrustDecision.Ask && askServerFirst(decision.question)) {
            proveOrAsk(host, { with(foreignHosts) }) { decideOwn(certs, host, with) }
        } else {
            enforce(decision, host) { with(foreignHosts) }
        }
    }

    /** A code just scanned is the stronger word and answers itself; everything else may be proven if the question is provable. */
    private fun askServerFirst(f: CertificateUnresolved): Boolean =
        f.provable && pins.codeLeaf(f.key) == null && !pins.fromCode(f.key)

    /**
     * The server's proof in place of the dialog. Asked once per handshake; without a valid one the question goes to
     * the human as if nobody had asked. This handshake then goes on only over the leaf the proof named.
     */
    private fun proveOrAsk(host: String, system: () -> Unit, decideAgain: () -> TrustDecision): Unit = synchronized(proving) {
        val decision = decideAgain()
        val f = (decision as? TrustDecision.Ask)?.question
        if (f == null || !askServerFirst(f)) return enforce(decision, host, system)
        when (val answer = confirmation.ask(f, OneQuestionTrust(f))) {
            ServerAnswer.Proven -> question.confirmByProof(pins, f)
            is ServerAnswer.OtherKey -> {
                val shown = f.shownLeaf ?: f.fingerprint
                throw reported(CertificateUnresolved(f.key, shown, CertificateUnresolved.Kind.PROOF_MISMATCH, answer.key))
            }
            ServerAnswer.Unproven -> throw reported(f)
            ServerAnswer.Later -> throw CertificateException("Sign-in not readable while locked, so no proof and no question")
        }
    }

    /**
     * For the one connection that carries the request for the proof: it passes only a chain that leads to exactly
     * [asked] again. Its handshake then shows that whoever answers holds that leaf's key, and the root to be
     * remembered comes from the same chain. Nothing is remembered or reported here.
     */
    @Suppress("CustomX509TrustManager") // Stricter than PinTrust: a single known chain.
    private inner class OneQuestionTrust(private val asked: CertificateUnresolved) : X509ExtendedTrustManager() {
        private fun check(certs: Array<X509Certificate>, host: String?, with: (X509ExtendedTrustManager) -> Unit) {
            val decision = if (certs.isEmpty() || host != asked.key) null else decideOwn(certs, host, with)
            if (decision !is TrustDecision.Ask || !decision.question.sameAs(asked)) throw CertificateException("Not the chain in question")
        }

        override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, socket: Socket?): Unit =
            check(chain, key((socket as? SSLSocket)?.handshakeSession)) { it.checkServerTrusted(chain, authType, socket) }

        override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, engine: SSLEngine?): Unit =
            check(chain, key(engine?.handshakeSession)) { it.checkServerTrusted(chain, authType, engine) }

        override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String): Unit = check(chain, null) {}
        override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, socket: Socket?): Unit = noClient()
        override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, engine: SSLEngine?): Unit = noClient()
        override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String): Unit = noClient()
        override fun getAcceptedIssuers(): Array<X509Certificate> = this@PinTrust.acceptedIssuers
        private fun noClient(): Nothing = throw CertificateException("No client certificates here")
    }

    private fun decideOwn(certs: Array<X509Certificate>, host: String, with: (X509ExtendedTrustManager) -> Unit): TrustDecision {
        val rootPin = pins.pin(host)
        val facts = object : TrustFacts {
            override val key: String = host
            override val leaf: String = spkiFingerprint(certs[0])
            override val codeLeaf = pins.codeLeaf(host)
            override val pin = rootPin
            override val fromCode = rootPin != null && pins.fromCode(host)
            override val publicPin = rootPin != null && rootPin in systemRoots
            override fun matchesPin() = rootPin != null && chainMatchesPin(certs, rootPin)
            override fun chain() = chainState(certs, with)
            override fun leafPin() = pins.pin(leafPinKey(host))
            override fun announcedLeaves() = announcedLeavesOf(pins, host)
            override fun sameOperator(a: String, b: String) = this@PinTrust.sameOperator(a, b)
        }
        return decideTrust(facts)
    }

    private fun enforce(decision: TrustDecision, key: String?, system: () -> Unit) {
        when (decision) {
            TrustDecision.Trusted -> Unit
            TrustDecision.SystemOnly -> system()
            is TrustDecision.TrustedRecordingLeaf -> key?.let { pins.rememberPin(leafPinKey(it), decision.leaf) }
            is TrustDecision.Ask -> throw reported(decision.question)
            TrustDecision.Refused -> throw CertificateException("No host, so no comparison with the own server's pin")
        }
    }

    /** How the chain is valid and what it is anchored to. Public means: only via the system CAs, never via a user CA. */
    private fun chainState(chain: Array<X509Certificate>, with: (X509ExtendedTrustManager) -> Unit): ChainState {
        val public = runCatching { with(foreignHosts) }.isSuccess
        val viaUserCa = !public && runCatching { with(userCaTrust) }.isSuccess
        val root = when {
            public -> anchor(chain, foreignHosts.acceptedIssuers)
            viaUserCa -> anchor(chain, userCaTrust.acceptedIssuers)
            else -> null
        }
        return ChainState(public, viaUserCa, spkiFingerprint(root ?: chain.last()), anchored = root != null)
    }

    /** Both are system roots of the same known family; the O= in the subject is chosen by each CA itself. */
    private fun sameOperator(a: String, b: String): Boolean {
        if (a !in systemRoots || b !in systemRoots) return false
        return families[a]?.let { it == families[b] } ?: false
    }

    /** The system roots by fingerprint: a pin on one of them means „publicly valid“. */
    private val systemRoots: Map<String, X509Certificate> by lazy {
        foreignHosts.acceptedIssuers.associateBy(::spkiFingerprint)
    }

    private fun reported(f: CertificateUnresolved): CertificateUnresolved = f.also { question.report(it) }

    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, socket: Socket?): Unit =
        check(chain, key((socket as? SSLSocket)?.handshakeSession)) {
            it.checkServerTrusted(chain, authType, socket)
        }

    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, engine: SSLEngine?): Unit =
        check(chain, key(engine?.handshakeSession)) { it.checkServerTrusted(chain, authType, engine) }

    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String): Unit =
        withoutHost(chain) { foreignHosts.checkServerTrusted(chain, authType) }

    /** Without a host the decision is [decideWithoutHost]; a public pin counts only after the system check passed. */
    private fun withoutHost(chain: Array<X509Certificate>, system: () -> Unit) {
        val server = ownServer()
        val pin = server?.let(pins::pin)
        val publicPin = pin != null && pin in systemRoots
        if (publicPin) system()
        val facts = object : HostlessFacts {
            override val pin = pin
            override val publicPin = publicPin
            override val leaf = chain.firstOrNull()?.let(::spkiFingerprint)
            override fun matchesPin() = pin != null && chainMatchesPin(chain, pin)
            override fun root() = spkiFingerprint(anchor(chain, foreignHosts.acceptedIssuers) ?: chain.last())
            override fun leafPin() = server?.let { pins.pin(leafPinKey(it)) }
            override fun announcedLeaves() = server?.let { announcedLeavesOf(pins, it) }.orEmpty()
            override fun sameOperator(a: String, b: String) = this@PinTrust.sameOperator(a, b)
        }
        enforce(decideWithoutHost(facts), null, system)
    }

    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, socket: Socket?): Unit =
        userCaTrust.checkClientTrusted(chain, authType, socket)

    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, engine: SSLEngine?): Unit =
        userCaTrust.checkClientTrusted(chain, authType, engine)

    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String): Unit =
        userCaTrust.checkClientTrusted(chain, authType)

    override fun getAcceptedIssuers(): Array<X509Certificate> = userCaTrust.acceptedIssuers
}

/**
 * Trust for a server that no longer has to be the configured one: the deferred revocation after a server
 * change. [pin] under [key] applies just as for the app's own server. A deviation asks no one (its own
 * [CertificateQuestion]) and remembers nothing — it only aborts the handshake.
 */
public fun trustJob(
    userCaTrust: X509ExtendedTrustManager,
    system: X509ExtendedTrustManager,
    key: String,
    pin: String?,
): PinTrust {
    val job = key
    val store = object : PinStore {
        override fun pin(key: String): String? = pin.takeIf { key == job }
        override fun rememberPin(key: String, fingerprint: String) = Unit
    }
    return PinTrust(userCaTrust, store, ownServer = { job }, question = CertificateQuestion(), foreignHosts = system)
}

/**
 * Does a certificate of the chain carry the pin, and is everything below it validly signed from there? Just
 * finding the pin somewhere in the chain would not suffice: the certificate of an internal CA is public, an
 * attacker could attach it to their own chain.
 */
public fun chainMatchesPin(chain: Array<X509Certificate>, pin: String): Boolean {
    val i = chain.indexOfFirst { spkiFingerprint(it) == pin }
    if (i < 0 || !forServer(chain[0])) return false
    if (i == 0) return runCatching { chain[0].checkValidity() }.isSuccess
    return runCatching {
        val path = CertificateFactory.getInstance("X.509").generateCertPath(chain.take(i))
        val parameter = PKIXParameters(setOf(TrustAnchor(chain[i], null))).apply { isRevocationEnabled = false }
        CertPathValidator.getInstance("PKIX").validate(path, parameter)
    }.isSuccess
}

/**
 * May the leaf identify a server? The PKIX check up to the pin does not ask about the purpose; without this
 * check, a certificate for code signing or email would also pass under a pinned, in-house CA. Without an EKU
 * extension, every purpose is allowed (RFC 5280).
 */
internal fun forServer(sheet: X509Certificate): Boolean {
    val purposes = runCatching { sheet.extendedKeyUsage }.getOrElse { return false } ?: return true
    return EKU_SERVER in purposes || EKU_EACH in purposes
}

/**
 * Roots (SPKI-SHA-256, Base64) per operator, between which a public pin switches without
 * asking. Fixed rather than taken from the subject's O=: every CA writes into that whatever it
 * wants. Values computed with openssl from the roots (Mozilla store, 14.11.2026).
 */
public val CA_FAMILIES: Map<String, String> = mapOf(
    "C5+lpZ7tcVwmwQIMcRtPbsQtWLABXhQzejna0wHFr8M=" to "Let's Encrypt", // ISRG Root X1
    "diGVwiVYbubAI3RW4hB9xU8e/CH2GnkuvVFZE8zmgzI=" to "Let's Encrypt", // ISRG Root X2
    "hxqRlPTu1bMS/0DITB1SSu0vd4u/8l8TjPgfaAp63Gc=" to "Google Trust Services", // GTS Root R1
    "QXnt2YHvdHR3tJYmQIr0Paosp6t/nggsEGD4QJZ3Q0g=" to "Google Trust Services", // GTS Root R3
    "mEflZT5enoR1FuXLgYYGqnVEoZvmf9c2bVBpiOjYQ0c=" to "Google Trust Services", // GTS Root R4
    "x4QzPSC810K5/cMjb05Qm4k3Bw5zBn4lTdO/nEW/Td4=" to "Sectigo", // USERTrust RSA (ZeroSSL)
    "ICGRfpgmOUXIWcQ/HXPLQTkFPEFPoDyjvH7ohhQpjzs=" to "Sectigo", // USERTrust ECC (ZeroSSL)
    "i7WTqTvh0OioIruIfFR4kMPnBqrS2rdiVPl/s2uC/CY=" to "DigiCert", // Global Root G2
    "uUwZgwDOxcBXrQcntwu+kYFpkiVkOaezL0WYEZ3anJc=" to "DigiCert", // Global Root G3
)

/**
 * Until this day the list above counts as reviewed. CAs add and retire roots; a stale list would let a pin switch
 * silently to a root that left the operator. Past the day no root switches silently, each asks like a changed
 * key; `caFamiliesReview` (build.gradle.kts) warns 60 days ahead and stops a release build once it is due.
 */
public const val CA_FAMILIES_REVIEWED_UNTIL: String = "2027-11-14"

/** [CA_FAMILIES] while reviewed, else none: fail closed rather than trust an old list. */
public fun currentCaFamilies(today: LocalDate = LocalDate.now(ZoneOffset.UTC)): Map<String, String> =
    if (today <= LocalDate.parse(CA_FAMILIES_REVIEWED_UNTIL)) CA_FAMILIES else emptyMap()

private const val EKU_SERVER = "1.3.6.1.5.5.7.3.1"
private const val EKU_EACH = "2.5.29.37.0"

/**
 * The authority from the trust store that issued the topmost sent certificate
 * (or is it itself). Servers mostly don't send the root along; without this step
 * the pin would be an intermediate, which the CA can replace.
 */
internal fun anchor(chain: Array<X509Certificate>, trusted: Array<X509Certificate>): X509Certificate? {
    val top = chain.lastOrNull() ?: return null
    return trusted.firstOrNull {
        it.subjectX500Principal == top.issuerX500Principal && runCatching { top.verify(it.publicKey) }.isSuccess
    }
}
