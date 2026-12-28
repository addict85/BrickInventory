package ch.brickinventoryapp.model.trust

import java.util.Base64

// The notation in which a fingerprint is shown and typed in: the certificate dialog (app) and the
// sign-in (feature-login) share it with the trust check, so it lies here instead of in core-security.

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

/** A fingerprint in the format of the QR field `fp`: Base64 of exactly 32 bytes (SPKI SHA-256). */
public fun isFingerprint(text: String?): Boolean =
    text != null && runCatching { Base64.getDecoder().decode(text.trim()).size == 32 }.getOrDefault(false)

/**
 * Hex characters from the end of the fingerprint that must be typed in from a second source
 * (web app, browser). 32 = 128 bits: grinding own keys until the end matches stays out of
 * reach, which 24 hex would not be (see CertificateCode in core-security).
 */
internal const val FINGERPRINT_TYPE_IN = 32

/**
 * What a transcript is good for. „Too short“ is a different answer from „doesn't match“:
 * whoever copied `AB:CD:…` with its colons has typed fewer hex digits than it looks.
 */
public enum class Transcript {
    EMPTY, TOO_SHORT, DOES_NOT_MATCH, MATCHES;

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
                typed.any { it !in "0123456789ABCDEF" } -> DOES_NOT_MATCH
                typed.length < FINGERPRINT_TYPE_IN -> TOO_SHORT
                fingerprintReadable(fp).replace(":", "").endsWith(typed) -> MATCHES
                else -> DOES_NOT_MATCH
            }
        }
    }
}
