package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.CertificateUnresolved
import ch.brickinventoryapp.model.trust.CodeCheck
import ch.brickinventoryapp.model.trust.Transcript
import ch.brickinventoryapp.model.trust.leafPinKey
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import java.net.Socket
import java.security.MessageDigest
import java.security.cert.X509Certificate
import java.util.Base64
import javax.net.ssl.SSLEngine
import javax.net.ssl.X509ExtendedTrustManager

/**
 * The CAs the own server's clients trust: system only, or also user-installed ones when switched on. Asked per
 * connection, so the switch acts without restart; off by default, since anyone briefly holding the device can add a CA.
 */
// Own TrustManager on purpose: it delegates to the system and only decides whether user CAs count.
@Suppress("CustomX509TrustManager")
public class ChoiceTrust(
    private val system: X509ExtendedTrustManager,
    /** Only on first need: the CA store reads hundreds of certificates from disk. */
    private val withUser: Lazy<X509ExtendedTrustManager>,
    private val userAllowed: () -> Boolean,
) : X509ExtendedTrustManager() {

    private fun choice() = if (userAllowed()) withUser.value else system

    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, socket: Socket?): Unit =
        choice().checkServerTrusted(chain, authType, socket)

    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, engine: SSLEngine?): Unit =
        choice().checkServerTrusted(chain, authType, engine)

    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String): Unit =
        choice().checkServerTrusted(chain, authType)

    // The app doesn't identify itself via a certificate; client checks stay with the system.
    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, socket: Socket?): Unit =
        system.checkClientTrusted(chain, authType, socket)

    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, engine: SSLEngine?): Unit =
        system.checkClientTrusted(chain, authType, engine)

    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String): Unit =
        system.checkClientTrusted(chain, authType)

    override fun getAcceptedIssuers(): Array<X509Certificate> = choice().acceptedIssuers
}

/** SHA-256 over the SubjectPublicKeyInfo, Base64 — the form of the QR field `fp`. */
public fun spkiFingerprint(certificate: X509Certificate): String =
    Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(certificate.publicKey.encoded))

/** Under this key a pin applies: host and port, without scheme and path. */
public fun pinKey(serverUrl: String): String? {
    val url = serverUrl.trim().trimEnd('/').toHttpUrlOrNull() ?: return null
    return if (url.isHttps) "${url.host.lowercase()}:${url.port}" else null
}

/**
 * Does a fingerprint point to a system root (without user CAs)? Such a pin
 * requires a chain the system check accepts anyway; any other one from a
 * foreign source (QR code) only counts once typed in.
 */
public fun interface SystemRoots {
    public fun contains(fingerprint: String): Boolean
}

/** The remembered pins: on the device SharedPreferences (DeviceTrust), in the test a map. */
public interface PinStore {
    public fun pin(key: String): String?
    public fun rememberPin(key: String, fingerprint: String)

    /**
     * Does the pin come from a code just scanned (held, not yet remembered)?
     * Then the server must show exactly that one, even via a public CA.
     */
    public fun fromCode(key: String): Boolean = false

    /**
     * The server certificate's key a just-scanned code names (QR field `leaf`), held like
     * [fromCode]. Null without a code or from an older web app: then nothing more is compared.
     */
    public fun codeLeaf(key: String): String? = null
}

/**
 * What is currently waiting for a decision. The handshake runs on an
 * OkHttp thread; the UI reads this and shows a dialog.
 */
public interface CertificateQuestion {
    public val open: StateFlow<CertificateUnresolved?>
    public fun report(question: CertificateUnresolved)
    public fun confirm(pins: PinStore, input: String? = null): Boolean

    /**
     * Yes by a code from the web app ([CertificateCode]): the certificate code or the sign-in code
     * with the server's key. The whole fingerprint from a second source, so it counts wherever a
     * transcript would — never for a question that is not [CertificateUnresolved.confirmable].
     */
    public fun confirmByCode(pins: PinStore, payload: String?): CodeCheck

    /**
     * Yes by the server key of a sign-in code scanned before the connection (QR field `leaf`), so the
     * user is not asked to scan the same code twice. Only under a publicly valid chain: anyone can print
     * such a code, so for a private CA or a changed key the dialog keeps demanding the transcript.
     */
    public fun confirmByLeaf(pins: PinStore, leaf: String): CodeCheck

    /**
     * Yes by the server's own proof ([ServerAnswer.Proven]) for [question], which was never reported. An open
     * dialog about the same chain closes: another connection asked before the proof succeeded.
     */
    public fun confirmByProof(pins: PinStore, question: CertificateUnresolved)
    public fun discard()

    /** The one way to build it, for Hilt and tests alike; the implementation stays internal. */
    public companion object {
        public operator fun invoke(): CertificateQuestion = CertificatePrompt()
    }
}

internal class CertificatePrompt : CertificateQuestion {
    private val _open = MutableStateFlow<CertificateUnresolved?>(null)
    override val open: StateFlow<CertificateUnresolved?> = _open.asStateFlow()

    override fun report(question: CertificateUnresolved) {
        // An already open dialog stays as it is; several fetches fail at the same time.
        if (_open.value == null) _open.value = question
    }

    /**
     * Yes: from now on exactly this key applies for this server. Where
     * [CertificateUnresolved.transcriptNeeded] applies, only with [input] from a second source
     * ([Transcript.confirmed]): a tap alone would be exactly what an attacker in between would need.
     */
    override fun confirm(pins: PinStore, input: String?): Boolean {
        val f = _open.value ?: return false
        if (!f.confirmable) return false
        if (f.transcriptNeeded && !Transcript.confirmed(input, f.fingerprint)) return false
        adopt(pins, f)
        return true
    }

    override fun confirmByCode(pins: PinStore, payload: String?): CodeCheck =
        decide(pins) { CertificateCode.check(payload, it) }

    override fun confirmByLeaf(pins: PinStore, leaf: String): CodeCheck =
        decide(pins) { if (it.kind in PUBLIC_CHAIN) CertificateCode.checkLeaf(leaf, it) else CodeCheck.DOES_NOT_MATCH }

    /** The one place where a code's verdict becomes a pin; a deviation from a code never does. */
    private fun decide(pins: PinStore, check: (CertificateUnresolved) -> CodeCheck): CodeCheck {
        val f = _open.value ?: return CodeCheck.DOES_NOT_MATCH
        if (!f.confirmable) return CodeCheck.DOES_NOT_MATCH
        return check(f).also { if (it == CodeCheck.MATCHES) adopt(pins, f) }
    }

    override fun confirmByProof(pins: PinStore, question: CertificateUnresolved) {
        remember(pins, question)
        _open.update { if (it != null && it.sameAs(question)) null else it }
    }

    private fun adopt(pins: PinStore, f: CertificateUnresolved) {
        remember(pins, f)
        _open.value = null
    }

    private fun remember(pins: PinStore, f: CertificateUnresolved) {
        pins.rememberPin(f.storeKey, f.fingerprint)
        f.leaf?.let { pins.rememberPin(leafPinKey(f.key), it) }
    }

    override fun discard() {
        _open.value = null
    }

    private companion object {
        /** The questions whose chain the system already accepted; only there may a printed code stand in for typing. */
        val PUBLIC_CHAIN = setOf(CertificateUnresolved.Kind.FIRST_CONTACT, CertificateUnresolved.Kind.KEY_NEW)
    }
}
