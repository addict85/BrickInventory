package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.CertificateUnresolved
import ch.brickinventoryapp.model.trust.sheetPinKey
import java.net.Socket
import java.security.cert.CertPathValidator
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.PKIXParameters
import java.security.cert.TrustAnchor
import java.security.cert.X509Certificate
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
    /** Roots between which a public pin may silently switch ([CA_FAMILIES]). */
    private val families: Map<String, String> = CA_FAMILIES,
) : X509ExtendedTrustManager() {

    private fun key(session: SSLSession?): String? =
        session?.peerHost?.let { "${it.lowercase()}:${session.peerPort}" }

    private fun check(chain: Array<X509Certificate>, key: String?, with: (X509ExtendedTrustManager) -> Unit) {
        if (key == null) return withoutHost(chain) { with(foreignHosts) }
        if (chain.isEmpty() || key != ownServer()) return with(foreignHosts)
        checkCodeLeaf(chain[0], key)
        // Without a pin, trust is never silent; what the follow-up question is depends on the chain's status.
        val pin = pins.pin(key) ?: throw situation(chain, with).let {
            reported(CertificateUnresolved(key, it.fingerprint, it.kindWithoutPin, sheet = spkiFingerprint(chain[0])))
        }
        val fromCode = pins.fromCode(key)
        // A pin on a system root only counts via the system check including Certificate
        // Transparency: if the server sends the root along, the comparison would bypass the CT check.
        val publicPin = pin in systemRoots
        if (!publicPin && fitsToPin(chain, pin)) return
        val situation = situation(chain, with)
        if (carriesPin(situation, pin, publicPin, fromCode)) return if (publicPin) checkSheet(chain, key, fromCode) else Unit
        val kind = if (fromCode) CertificateUnresolved.Kind.CODE_MISMATCH else CertificateUnresolved.Kind.CHANGED
        throw reported(CertificateUnresolved(key, situation.fingerprint, kind, expected = pin, sheet = spkiFingerprint(chain[0])))
    }

    /**
     * Before any pin or question: a different server key than the code names is a redirected
     * connection or a stale code, and neither a public chain nor a confirmed root may let it through.
     */
    private fun checkCodeLeaf(leaf: X509Certificate, key: String) {
        val wanted = pins.codeLeaf(key) ?: return
        val shown = spkiFingerprint(leaf)
        if (shown != wanted) {
            throw reported(
                CertificateUnresolved(
                    key,
                    shown,
                    CertificateUnresolved.Kind.CODE_MISMATCH,
                    expected = wanted
                )
            )
        }
    }

    /** How the chain is valid and what it is anchored to. Public means: only via the system CAs, never via a user CA. */
    private fun situation(chain: Array<X509Certificate>, with: (X509ExtendedTrustManager) -> Unit): ChainState {
        val public = runCatching { with(foreignHosts) }.isSuccess
        val viaUserCa = !public && runCatching { with(userCaTrust) }.isSuccess
        val root = when {
            public -> anchor(chain, foreignHosts.acceptedIssuers)
            viaUserCa -> anchor(chain, userCaTrust.acceptedIssuers)
            else -> null
        }
        return ChainState(public, viaUserCa, root, spkiFingerprint(root ?: chain.last()))
    }

    /**
     * A public pin binds to the pinned root or one of the same operator, or any misissued public chain would do.
     * Intermediates and roots of a family switch silently; another operator counts as a changed key. A code demands its root.
     */
    private fun carriesPin(situation: ChainState, pin: String, publicPin: Boolean, fromCode: Boolean): Boolean =
        if (publicPin) {
            situation.public && (situation.fingerprint == pin || !fromCode && sameOperator(pin, situation.fingerprint))
        } else {
            situation.viaUserCa && situation.root != null && situation.fingerprint == pin
        }

    /**
     * Under a public root, any chain from that CA suffices; the leaf's key narrows it down to this server. If it's
     * missing (older version), it is now remembered; a code from the signed-in screen swaps it without a question.
     * A new key signed by an intermediate already seen with a confirmed key of this server is a renewal and passes,
     * so a routine ACME renewal does not train the user to type off; a key from any other intermediate asks.
     */
    private fun checkSheet(chain: Array<X509Certificate>, key: String, fromCode: Boolean) {
        val newValue = spkiFingerprint(chain[0])
        val wanted = pins.pin(sheetPinKey(key))
        val issuer = issuerOf(chain, systemRoots.keys)
        val known = pins.knownIssuers(key)
        val accepted = wanted == newValue || wanted == null || fromCode || issuer != null && issuer in known
        if (!accepted) {
            throw reported(CertificateUnresolved(key, newValue, CertificateUnresolved.Kind.KEY_NEW, expected = wanted))
        }
        if (wanted != newValue) pins.rememberPin(sheetPinKey(key), newValue)
        if (issuer != null && issuer !in known) {
            pins.rememberPin(issuerPinKey(key), (listOf(issuer) + known).take(ISSUERS_KEPT).joinToString(" "))
        }
    }

    /** May the leaf of a chain without host pass the leaf pin: the same key, or a renewal under a known issuer? */
    private fun renewedUnderKnownIssuer(chain: Array<X509Certificate>, key: String, sheet: String?): Boolean {
        val leaf = chain.firstOrNull()?.let(::spkiFingerprint) ?: return false
        return sheet == null || leaf == sheet || issuerOf(chain, systemRoots.keys)?.let { it in pins.knownIssuers(key) } == true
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

    /**
     * Without a host (no handshake session, no version with a socket) there is no way to
     * tell whether it's the app's own server. If it has its own pin, the chain must
     * carry it: otherwise a system CA would suffice where the pin demands a specific authority.
     */
    private fun withoutHost(chain: Array<X509Certificate>, system: () -> Unit) {
        val pin = ownServer()?.let(pins::pin)
        if (pin == null) return system()
        if (pin in systemRoots) {
            system()
            val root = spkiFingerprint(anchor(chain, foreignHosts.acceptedIssuers) ?: chain.last())
            val own = ownServer()
            val sheetFits = own != null && renewedUnderKnownIssuer(chain, own, pins.pin(sheetPinKey(own)))
            if ((root == pin || sameOperator(pin, root)) && sheetFits) return
        } else if (fitsToPin(chain, pin)) return
        throw CertificateException("No host, so no comparison with the own server's pin")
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
public fun fitsToPin(chain: Array<X509Certificate>, pin: String): Boolean {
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

/** Where the intermediates seen with a confirmed leaf are kept, beside [sheetPinKey]. */
private fun issuerPinKey(key: String): String = "$key#issuer"

/** CAs rotate between a few intermediates (Let's Encrypt: two to three per key type); older ones fall out. */
private const val ISSUERS_KEPT = 4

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

/** How a chain is valid: only with the system CAs, only via a user CA, or not at all; plus its anchor. */
private class ChainState(
    val public: Boolean,
    val viaUserCa: Boolean,
    val root: X509Certificate?,
    val fingerprint: String,
) {
    /** Without a pin, a question to the human: first contact, user CA, or unknown CA. */
    val kindWithoutPin: CertificateUnresolved.Kind get() = when {
        public -> CertificateUnresolved.Kind.FIRST_CONTACT
        viaUserCa -> CertificateUnresolved.Kind.USER_CA
        else -> CertificateUnresolved.Kind.UNKNOWN_CA
    }
}

/**
 * The intermediate that signed the leaf, by SPKI; null if the leaf hangs directly from a system root, since
 * "same issuer" would then mean any leaf of the CA. Searched among the sent certificates by signature, not by
 * position: the server chooses the order.
 */
private fun issuerOf(chain: Array<X509Certificate>, systemRoots: Set<String>): String? {
    val leaf = chain.firstOrNull() ?: return null
    return chain.drop(1).firstOrNull {
        it.subjectX500Principal == leaf.issuerX500Principal && runCatching { leaf.verify(it.publicKey) }.isSuccess
    }?.let(::spkiFingerprint)?.takeIf { it !in systemRoots }
}

/** The intermediates seen with a confirmed leaf of [key], newest first ([ISSUERS_KEPT] at most). */
private fun PinStore.knownIssuers(key: String): List<String> =
    pin(issuerPinKey(key))?.split(' ')?.filter { it.isNotEmpty() }.orEmpty()
