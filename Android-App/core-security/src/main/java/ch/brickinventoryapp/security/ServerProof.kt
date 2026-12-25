package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.CertificateUnresolved
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import javax.net.ssl.X509ExtendedTrustManager

/** What the server said about the key a connection showed. */
public sealed interface ServerAnswer {
    /** It knows this app's sign-in and names exactly the key shown: as good as a scanned code. */
    public data object Proven : ServerAnswer

    /** It knows the sign-in and names another [key]: someone else answers under its address. */
    public class OtherKey(public val key: String) : ServerAnswer

    /** No valid proof, for whatever reason; the human decides as without one. */
    public data object Unproven : ServerAnswer

    /** The sign-in cannot be read right now (locked): neither a proof nor a question nobody would see. */
    public data object Later : ServerAnswer
}

/**
 * Asks the own server to confirm its key with the sign-in the app already has (docs/SECURITY-DESIGN.md, “The server
 * proves itself”). Called on the handshake's thread, so an implementation bounds its time.
 */
public fun interface ServerConfirmation {
    /** [trust] accepts only the chain [question] is about; the request must go over a connection with it. */
    public fun ask(question: CertificateUnresolved, trust: X509ExtendedTrustManager): ServerAnswer
}

/**
 * One request for a proof (shared/server-proof.json). App and server share K, the SHA-256 of the app token; only
 * [id], a hash of K under a label of its own, and a fresh [nonce] go out, and neither leads back to K.
 */
public class ServerProof(token: String, random: SecureRandom = SecureRandom()) {
    private val k = sha256(token)

    public val id: String = hex(sha256("$ID_LABEL:${hex(k)}"))

    public val nonce: String = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(NONCE_BYTES).also(random::nextBytes))

    /**
     * Judges the answer to [question]. The HMAC first: the server's [spki] counts only once the proof covers it, along
     * with this nonce and the address the app itself connects to.
     */
    public fun judge(question: CertificateUnresolved, spki: String, proof: String): ServerAnswer {
        val host = question.key.substringBeforeLast(':')
        val port = question.key.substringAfterLast(':')
        val expected = Mac.getInstance(HMAC).run {
            init(SecretKeySpec(k, HMAC))
            doFinal(listOf(PROOF_LABEL, nonce, host, port, spki).joinToString("\n").toByteArray(Charsets.UTF_8))
        }
        val got = runCatching { Base64.getDecoder().decode(proof) }.getOrNull()
        return when {
            got == null || !MessageDigest.isEqual(expected, got) -> ServerAnswer.Unproven
            spki == question.shownLeaf -> ServerAnswer.Proven
            else -> ServerAnswer.OtherKey(spki)
        }
    }

    private companion object {
        const val ID_LABEL = "brickinventory-server-proof-id:v1"
        const val PROOF_LABEL = "brickinventory-server-proof:v1"
        const val HMAC = "HmacSHA256"
        const val NONCE_BYTES = 32

        fun sha256(text: String): ByteArray = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
        fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }
    }
}
