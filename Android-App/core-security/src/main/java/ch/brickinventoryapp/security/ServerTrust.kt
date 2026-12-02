package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.CertificateUnresolved
import ch.brickinventoryapp.model.trust.CodeCheck
import ch.brickinventoryapp.model.trust.sheetPinKey
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import java.net.Socket
import java.security.MessageDigest
import java.security.cert.X509Certificate
import java.util.Base64
import javax.net.ssl.SSLEngine
import javax.net.ssl.X509ExtendedTrustManager

/**
 * Which certificate authorities the clients of the app's own server trust: only the system CAs, or, on
 * explicit setting, additionally the ones the user installed. Asked on every connection setup, so the switch
 * takes effect without a restart. A user-installed CA can be planted by anyone who briefly gets hold of the
 * device or manages it — which is why the default is off (DevicesStore).
 */
// Own TrustManager on purpose: it delegates to the system check and
// only chooses whether user CAs count too.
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

/** A fingerprint in the format of `fp`: Base64 of exactly 32 bytes. */
public fun isFingerprint(text: String?): Boolean =
    text != null && runCatching { Base64.getDecoder().decode(text.trim()).size == 32 }.getOrDefault(false)

/**
 * What the dialog shows before typing it in: only the first 8 hex characters, for orientation on which row in
 * the web app is meant. The last 32 are typed in ([Transcript.confirmed]); if they stood here too, one would
 * copy them from the attacker's screen instead of from the second source.
 */
public fun fingerprintStart(fp: String): String = fingerprintReadable(fp).take(11) + " …"

/**
 * For display: hex in pairs with colons, exactly as the web app shows it under
 * „Server-Zertifikat“ (`fp_hex`). Same notation means: comparable character for
 * character, without converting.
 */
public fun fingerprintReadable(fp: String): String =
    runCatching { Base64.getDecoder().decode(fp) }.getOrNull()
        ?.joinToString(":") { "%02X".format(it) } ?: fp

/** Under this key a pin applies: host and port, without scheme and path. */
public fun pinKey(serverUrl: String): String? {
    val url = serverUrl.trim().trimEnd('/').toHttpUrlOrNull() ?: return null
    return if (url.isHttps) "${url.host.lowercase()}:${url.port}" else null
}

/**
 * Does a fingerprint point to a system root (without user CAs)? Such a pin
 * requires a publicly valid, CT-checked chain anyway; any other one from a
 * foreign source (QR code) only counts once typed in.
 */
public fun interface SystemRoots {
    public fun contains(fingerprint: String): Boolean
}

/** The remembered pins: on the device SharedPreferences (DevicesStore), in the test a map. */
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
     * transcript would — never for [CertificateUnresolved.Kind.CODE_MISMATCH].
     */
    public fun confirmByCode(pins: PinStore, payload: String?): CodeCheck

    /**
     * Yes by the server key of a sign-in code scanned before the connection (QR field `leaf`): the
     * same comparison as a scan in the dialog, so the user is not asked to scan the same code twice.
     */
    public fun confirmByLeaf(pins: PinStore, leaf: String): CodeCheck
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
        if (f.kind == CertificateUnresolved.Kind.CODE_MISMATCH) return false
        if (f.transcriptNeeded && !Transcript.confirmed(input, f.fingerprint)) return false
        adopt(pins, f)
        return true
    }

    override fun confirmByCode(pins: PinStore, payload: String?): CodeCheck =
        decide(pins) { CertificateCode.check(payload, it) }

    override fun confirmByLeaf(pins: PinStore, leaf: String): CodeCheck =
        decide(pins) { CertificateCode.checkLeaf(leaf, it) }

    /** The one place where a code's verdict becomes a pin; a deviation from a code never does. */
    private fun decide(pins: PinStore, check: (CertificateUnresolved) -> CodeCheck): CodeCheck {
        val f = _open.value ?: return CodeCheck.FITS_NOT
        if (f.kind == CertificateUnresolved.Kind.CODE_MISMATCH) return CodeCheck.FITS_NOT
        return check(f).also { if (it == CodeCheck.MATCHES) adopt(pins, f) }
    }

    private fun adopt(pins: PinStore, f: CertificateUnresolved) {
        pins.rememberPin(f.storeKey, f.fingerprint)
        f.sheet?.let { pins.rememberPin(sheetPinKey(f.key), it) }
        _open.value = null
    }

    override fun discard() {
        _open.value = null
    }
}

/**
 * Hex characters from the end of the fingerprint that must be typed in from a second source
 * (web app, browser). 32 = 128 bits: grinding own keys until the end matches stays out of
 * reach, which 24 hex would not be (see [CertificateCode]).
 */
internal const val FINGERPRINT_TYPE_IN = 32

/**
 * What a transcript is good for. „Too short“ is a different answer from „doesn't match“:
 * whoever copied `AB:CD:…` with its colons has typed fewer hex digits than it looks.
 */
public enum class Transcript {
    EMPTY, TO_SHORT, FITS_NOT, MATCHES;

    public companion object {
        /** That many hex characters from the end of the fingerprint; colons and spaces don't count. */
        public const val NEEDED: Int = FINGERPRINT_TYPE_IN

        public fun confirmed(input: String?, fp: String): Boolean = of(input, fp) == MATCHES

        public fun of(input: String?, fp: String): Transcript {
            val raw = input?.trim().orEmpty()
            if (raw.isNotEmpty() && raw == fp) return MATCHES
            val typed = raw.uppercase().filter { it.isLetterOrDigit() }
            return when {
                typed.isEmpty() -> EMPTY
                typed.any { it !in "0123456789ABCDEF" } -> FITS_NOT
                typed.length < FINGERPRINT_TYPE_IN -> TO_SHORT
                fingerprintReadable(fp).replace(":", "").endsWith(typed) -> MATCHES
                else -> FITS_NOT
            }
        }
    }
}
