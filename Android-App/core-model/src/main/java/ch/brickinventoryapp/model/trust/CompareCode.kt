package ch.brickinventoryapp.model.trust

import java.nio.ByteBuffer
import java.security.MessageDigest
import java.security.SecureRandom

/**
 * The short comparison of a scanned code's key with the web app (shared/pairing-compare-code.json).
 * The app picks [nonce] only after it has read the key, so whoever planted the code committed to
 * their key before the nonce existed and cannot grind one that yields the web app's code.
 */
public object CompareCode {
    private const val MODULUS = 1_000_000L
    private const val DIGITS = 6
    private const val HALF = 3
    private const val UNSIGNED = 0xFFFF_FFFFL

    public fun nonce(random: SecureRandom = SecureRandom()): String =
        random.nextInt(MODULUS.toInt()).toString().padStart(DIGITS, '0')

    /** Six digits from SHA-256 over the code's `fp` (Base64, as in the QR code) and the nonce. */
    public fun of(fingerprint: String, nonce: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest("brickinventory-compare:v1:$fingerprint:$nonce".toByteArray(Charsets.UTF_8))
        val first = ByteBuffer.wrap(digest, 0, Int.SIZE_BYTES).int.toLong() and UNSIGNED
        return (first % MODULUS).toString().padStart(DIGITS, '0')
    }

    /** „578 733“: two groups of three are read and compared without losing one's place. */
    public fun readable(code: String): String = code.take(HALF) + " " + code.drop(HALF)
}
