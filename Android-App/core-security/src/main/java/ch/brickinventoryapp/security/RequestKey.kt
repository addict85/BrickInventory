package ch.brickinventoryapp.security

import android.os.Build
import android.security.KeyStoreException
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
    /**
     * Always a new key, with [challenge] in its attestation; the chain as DER, leaf first. A device that cannot
     * attest gives a key all the same, with only its own certificate.
     */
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
    /**
     * Read and written only under the lock, together with the Keystore entry it stands for: a signature that read the
     * key while a sign-out deleted it would otherwise put the dead key back and end the next session.
     */
    private var cached: PrivateKey? = null

    private fun keystore() = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    @Synchronized
    private fun current(): PrivateKey? = cached ?: (keystore().getKey(alias, null) as? PrivateKey)?.also { cached = it }

    /** Whether [key] was still the current one when it failed; one that a sign-out removed says nothing about the access. */
    @Synchronized
    private fun drop(key: PrivateKey): Boolean = (cached === key).also { if (it) cached = null }

    /**
     * Null only without a key (an access that never bound one). A key that fails throws: sent unsigned, the request
     * would leave the device without proof, so an unreadable key ends the access and a busy Keystore means „later“.
     */
    override fun sign(message: ByteArray): ByteArray? {
        val key = try {
            current()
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
            throw SigningFailed(permanent = drop(key), e)
        } catch (e: GeneralSecurityException) {
            throw SigningFailed(permanent = false, e)
        } catch (e: ProviderException) {
            throw SigningFailed(permanent = false, e)
        }
    }

    // Signers wait for the new key: between the two they would find none and send without proof.
    @Synchronized
    override fun createWithAttestation(challenge: ByteArray): List<ByteArray> {
        discard()
        try {
            generate(challenge)
        } catch (e: ProviderException) {
            // Only a device that can never attest goes on without: a busy Keystore would otherwise bind an unproven key.
            if (e.passes()) throw e
            generate(null)
        }
        return keystore().getCertificateChain(alias)?.map { it.encoded }.orEmpty()
    }

    private fun ProviderException.passes(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && (cause as? KeyStoreException)?.isTransientFailure == true

    private fun generate(challenge: ByteArray?) {
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE).apply {
            initialize(
                KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                    .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .setAttestationChallenge(challenge)
                    .build()
            )
        }.generateKeyPair()
    }

    @Synchronized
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
