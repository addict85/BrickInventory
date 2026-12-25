package ch.brickinventoryapp.model.trust

import java.security.cert.CertificateException

/**
 * A connection that only the user can decide on. It aborts the handshake before a token goes
 * out; the UI asks. Here rather than in core-security so the state layer can carry the question
 * through `TrustRepository` without knowing the TLS implementation.
 */
public class CertificateUnresolved(
    public val key: String,
    public val fingerprint: String,
    public val kind: Kind,
    /** For [Kind.CHANGED] and [Kind.KEY_NEW]: the remembered pin. */
    public val expected: String? = null,
    /** The leaf's key; with a yes to the root pin it becomes the second pin. */
    public val sheet: String? = null,
    /** The system CAs accept the chain; a user CA or an unknown one does not count. */
    public val publicChain: Boolean = false,
) : CertificateException("Certificate of $key not confirmed ($kind)") {
    /**
     * The server certificate's own key in this question: a sign-in code's `leaf` must name it.
     * For [Kind.KEY_NEW] that is the asked [fingerprint] itself, otherwise the [sheet] beside the root.
     */
    public val shownLeaf: String? get() = if (kind == Kind.KEY_NEW) fingerprint else sheet

    /** Where a yes stores the [fingerprint]. */
    public val storeKey: String get() = if (kind == Kind.KEY_NEW) sheetPinKey(key) else key

    /**
     * May the server answer this itself with the app's sign-in (ServerProof in core-security)? Only under a publicly
     * valid chain: the token's hash also lies in the server's database, and whoever reads a backup of it should
     * still need a certificate for this name. For another chain a human compares.
     */
    public val provable: Boolean get() = publicChain && kind in setOf(Kind.FIRST_CONTACT, Kind.KEY_NEW, Kind.CHANGED)

    /** Can any yes answer it? Not once a scanned code or the server's own proof names another key. */
    public val confirmable: Boolean get() = kind != Kind.CODE_MISMATCH && kind != Kind.PROOF_MISMATCH

    /** The same question about the same chain, asked by another connection. */
    public fun sameAs(other: CertificateUnresolved): Boolean =
        key == other.key && kind == other.kind && fingerprint == other.fingerprint && sheet == other.sheet

    /**
     * A yes counts only with a transcript from a second source, on every API level: that the
     * system enforces Certificate Transparency on the app's own TrustManager path is unproven.
     * What is not [confirmable] needs none.
     */
    public val transcriptNeeded: Boolean get() = confirmable

    public enum class Kind {
        /** First contact, the chain is publicly valid: the fingerprint is typed in ([transcriptNeeded]). */
        FIRST_CONTACT,

        /** No known authority issued the certificate (self-issued, internal CA). */
        UNKNOWN_CA,

        /** Valid only via a user-installed CA: such a CA is planted by whoever briefly has the device. */
        USER_CA,

        /** The server shows a different key than the remembered one. */
        CHANGED,

        /** The server shows a different key than the code just scanned; code and server share one source. */
        CODE_MISMATCH,

        /** The server proved with the app's sign-in that its key is another than this connection shows. */
        PROOF_MISMATCH,

        /** Same public root, but a different server key than the remembered one (renewal or misissue). */
        KEY_NEW,
    }
}

/** The second pin of a server: the key of its leaf, alongside the pin of the root. */
public fun sheetPinKey(key: String): String = "$key#blatt"

/** The leaf keys the server announced for its next certificate, comma-separated. */
public fun announcedLeafKey(key: String): String = "$key#next"

/** What a scanned certificate code says about the certificate in question. */
public enum class CodeCheck {
    /** All 32 bytes equal the presented fingerprint. */
    MATCHES,

    /** A certificate code, but of a different key. */
    FITS_NOT,

    /** Our prefix, but a version or hash this app does not know (newer web app). */
    UNKNOWN_VERSION,

    /** Not a code of the web app at all (set barcode, foreign QR). */
    NOT_A_CODE,

    /** A sign-in code without the server's key: an http address or an older server. */
    WITHOUT_LEAF,
}

/** Whether a server's WebAuthn options belong to the configured address. */
public enum class RpIdFinding { MATCHES, MISSING, FOREIGN }
