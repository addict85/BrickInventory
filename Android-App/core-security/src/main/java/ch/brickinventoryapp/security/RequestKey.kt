package ch.brickinventoryapp.security

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import ch.brickinventoryapp.network.util.RequestSigner
import java.security.GeneralSecurityException
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.ProviderException
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/** The key that signs every request of a bound access (server: X-Request-Proof), and its binding at sign-in. */
public interface RequestKeyStore : RequestSigner {
    /** Always a new key, with [challenge] in its attestation; the chain as DER, leaf first. */
    public fun createWithAttestation(challenge: ByteArray): List<ByteArray>

    public fun discard()

    public companion object {
        /** Signs nothing: for clients and tests without a device key. */
        public val NONE: RequestKeyStore = object : RequestKeyStore {
            override fun sign(message: ByteArray): ByteArray? = null
            override fun createWithAttestation(challenge: ByteArray): List<ByteArray> = emptyList()
            override fun discard() = Unit
        }
    }
}

/**
 * Beside the step key, not that key: it needs the screen lock per use, this one must sign while the device is locked
 * (outbox, widget, price alerts), so no user authentication and no unlock requirement. TEE, not StrongBox: every
 * request is signed, and StrongBox takes a multiple per signature and serves only a few at a time.
 */
internal class KeystoreRequestKey(private val alias: String = ALIAS) : RequestKeyStore {
    @Volatile private var cached: PrivateKey? = null

    private fun keystore() = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    /** A failing keystore signs nothing: the server then refuses, and the app asks for a new sign-in with a new key. */
    override fun sign(message: ByteArray): ByteArray? = try {
        val key = cached ?: (keystore().getKey(alias, null) as? PrivateKey)?.also { cached = it }
        key?.let {
            Signature.getInstance(SCHEME).run {
                initSign(it)
                update(message)
                sign()
            }
        }
    } catch (_: GeneralSecurityException) {
        null
    } catch (_: ProviderException) {
        null
    }

    override fun createWithAttestation(challenge: ByteArray): List<ByteArray> {
        discard()
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE).apply {
            initialize(
                KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                    .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .setAttestationChallenge(challenge)
                    .build()
            )
        }.generateKeyPair()
        return keystore().getCertificateChain(alias)?.map { it.encoded }.orEmpty()
    }

    override fun discard() {
        cached = null
        keystore().deleteEntry(alias)
    }

    private companion object {
        const val KEYSTORE = "AndroidKeyStore"
        const val ALIAS = "request_signing"
        const val SCHEME = "SHA256withECDSA"
    }
}
