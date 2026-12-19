package ch.brickinventoryapp.security

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import ch.brickinventoryapp.model.trust.RequestSigner
import ch.brickinventoryapp.model.trust.SigningFailed
import java.security.GeneralSecurityException
import java.security.InvalidKeyException
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.ProviderException
import java.security.Signature
import java.security.UnrecoverableKeyException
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

    /**
     * Null only without a key (an access that never bound one). A key that fails throws: sent unsigned, the request
     * would leave the device without proof, so an unreadable key ends the access and a busy Keystore means „later“.
     */
    override fun sign(message: ByteArray): ByteArray? {
        val key = try {
            cached ?: (keystore().getKey(alias, null) as? PrivateKey)?.also { cached = it }
        } catch (e: UnrecoverableKeyException) {
            throw SigningFailed(permanent = true, e)
        } catch (e: GeneralSecurityException) {
            throw SigningFailed(permanent = false, e)
        } catch (e: ProviderException) {
            throw SigningFailed(permanent = false, e)
        } ?: return null
        return try {
            Signature.getInstance(SCHEME).run {
                initSign(key)
                update(message)
                sign()
            }
        } catch (e: InvalidKeyException) {
            cached = null
            throw SigningFailed(permanent = true, e)
        } catch (e: GeneralSecurityException) {
            throw SigningFailed(permanent = false, e)
        } catch (e: ProviderException) {
            throw SigningFailed(permanent = false, e)
        }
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
