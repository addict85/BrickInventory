package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.CertificateUnresolved
import ch.brickinventoryapp.model.trust.CodeCheck
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.security.MessageDigest
import java.util.Base64

/**
 * The QR code the web app shows in the menu under the name → Android app → Server certificate:
 * `brickinventory-cert:v1:spki-sha256:<64 hex>`. Always the whole hash and never a short form:
 * 24 hex digits would already be in reach of someone grinding keys of their own until the end fits.
 */
internal object CertificateCode {
    private const val PREFIX = "brickinventory-cert:"
    private const val VERSION = "v1"
    private const val HASH = "spki-sha256"
    private const val HASH_BYTES = 32

    /** The 32 bytes of a v1 code, or null; [check] says why not. */
    fun parse(payload: String?): ByteArray? = hexOf(payload)?.let { hex ->
        ByteArray(HASH_BYTES) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
    }

    /**
     * Compares the whole code with [fingerprint] (Base64, as in [CertificateUnresolved]). Constant
     * time, so the duration does not tell how many leading bytes were right.
     */
    fun check(payload: String?, fingerprint: String): CodeCheck {
        val scanned = parse(payload) ?: return refusal(payload)
        val presented = runCatching { Base64.getDecoder().decode(fingerprint) }.getOrNull()
            ?: return CodeCheck.DOES_NOT_MATCH
        return if (MessageDigest.isEqual(scanned, presented)) CodeCheck.MATCHES else CodeCheck.DOES_NOT_MATCH
    }

    /**
     * What a scanned code says about [question]: the certificate code is compared with the
     * question's fingerprint, the sign-in code from the web app's "Android-App" page with the
     * server's own key (its `leaf`). Both are the whole SHA-256, so either counts like a transcript.
     */
    fun check(payload: String?, question: CertificateUnresolved): CodeCheck {
        val signIn = signInFields(payload) ?: return check(payload, question.fingerprint)
        val leaf = (signIn["leaf"] as? JsonPrimitive)?.takeIf { it.isString }?.content
            ?: return CodeCheck.WITHOUT_LEAF
        return checkLeaf(leaf, question)
    }

    /** A server key from a sign-in code against the key the server presented in [question]. */
    fun checkLeaf(leaf: String, question: CertificateUnresolved): CodeCheck = sameKey(leaf, question.shownLeaf)

    /** The fields of a sign-in code (`{"url": …, "token": "bim:…", …}`), or null for anything else. */
    private fun signInFields(payload: String?): JsonObject? {
        val text = payload?.trim().orEmpty()
        if (!text.startsWith("{")) return null
        val fields = runCatching { Json.parseToJsonElement(text) as? JsonObject }.getOrNull() ?: return null
        val token = (fields["token"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        return fields.takeIf { token?.startsWith("bim:") == true }
    }

    /** Two Base64 keys of 32 bytes, compared in constant time; anything unreadable never fits. */
    private fun sameKey(scanned: String, shown: String?): CodeCheck {
        val a = decoded(scanned) ?: return CodeCheck.DOES_NOT_MATCH
        val b = shown?.let(::decoded) ?: return CodeCheck.DOES_NOT_MATCH
        return if (MessageDigest.isEqual(a, b)) CodeCheck.MATCHES else CodeCheck.DOES_NOT_MATCH
    }

    private fun decoded(fp: String): ByteArray? =
        runCatching { Base64.getDecoder().decode(fp.trim()) }.getOrNull()?.takeIf { it.size == HASH_BYTES }

    /**
     * The hex part of a v1 code, lower case and without separators. Case and pair separators
     * (`:`, spaces) are tolerated: they do not change the value, and the web app shows `AB:CD:…`.
     */
    private fun hexOf(payload: String?): String? {
        val parts = versionAndHash(payload) ?: return null
        if (!parts[0].equals(VERSION, ignoreCase = true) || !parts[1].equals(HASH, ignoreCase = true)) return null
        val hex = parts[2].filterNot { it == ':' || it.isWhitespace() }.lowercase()
        return hex.takeIf { it.length == HASH_BYTES * 2 && it.all { c -> c in "0123456789abcdef" } }
    }

    private fun versionAndHash(payload: String?): List<String>? {
        val text = payload?.trim().orEmpty()
        if (!text.startsWith(PREFIX, ignoreCase = true)) return null
        return text.substring(PREFIX.length).split(':', limit = 3).takeIf { it.size == 3 }
    }

    /** Our prefix with an unknown version or hash gets its own message: the app may be too old. */
    private fun refusal(payload: String?): CodeCheck {
        if (!payload.orEmpty().trim().startsWith(PREFIX, ignoreCase = true)) return CodeCheck.NOT_A_CODE
        val parts = versionAndHash(payload)
        val known = parts != null && parts[0].equals(VERSION, ignoreCase = true) && parts[1].equals(HASH, ignoreCase = true)
        return if (known) CodeCheck.NOT_A_CODE else CodeCheck.UNKNOWN_VERSION
    }
}
