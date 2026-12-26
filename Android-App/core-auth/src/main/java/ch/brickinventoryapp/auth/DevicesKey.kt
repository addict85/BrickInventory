package ch.brickinventoryapp.auth

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.PublicKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/**
 * What the step guard needs from its Keystore key: a released signature, the public part to check it and an
 * attested chain for the server. An interface so the guard's paths run in a unit test with a software key.
 */
public interface StepKey : AttestableKey {
    /** A signature prepared for signing; it signs only after the screen lock released it. Throws without a key. */
    public fun signature(): Signature
    public fun public(): PublicKey
}

/** The key behind the step guard; the server knows its public part. */
internal object DevicesKey : KeystoreKey("schrittschutz"), StepKey

/**
 * The key behind the app lock; its own, so discarding it doesn't affect the server's. A new one opens only with the
 * screen lock: nobody has confirmed yet whose fingers are enrolled ([WatchedUnlockKey] covers later enrolments).
 */
internal object AppLockKey : KeystoreKey(LegacyNames.APP_LOCK_ALIAS, credentialFirst = true)

/**
 * A Keystore key EC P-256 that only signs per use after strong biometrics or
 * the screen lock (validity 0). Removing the screen lock invalidates it; then a new
 * one is created. A new fingerprint does not, since it also accepts the screen lock.
 */
internal open class KeystoreKey(
    private val alias: String,
    /** A fresh key accepts only the screen lock until [renew] after its first use. */
    private val credentialFirst: Boolean = false,
) : UnlockKey, AttestableKey {
    private fun memory() = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    /** A signature prepared for signing; it can only sign after the release. */
    override fun signature(): Signature {
        val ks = memory()
        val key = ks.getKey(alias, null) as? PrivateKey ?: generate(credentialOnly = credentialFirst)
        return try {
            Signature.getInstance(StepApproval.SIGNATURE_SCHEME).apply { initSign(key) }
        } catch (_: KeyPermanentlyInvalidatedException) {
            ks.deleteEntry(alias)
            Signature.getInstance(StepApproval.SIGNATURE_SCHEME).apply { initSign(generate(credentialOnly = credentialFirst)) }
        }
    }

    /** Read from the key itself, so the state survives the process without a store of its own. */
    override fun credentialOnly(): Boolean = runCatching {
        val key = memory().getKey(alias, null) as? PrivateKey ?: return false
        val info = KeyFactory.getInstance(key.algorithm, KEYSTORE).getKeySpec(key, KeyInfo::class.java)
        info.userAuthenticationType == KeyProperties.AUTH_DEVICE_CREDENTIAL
    }.getOrDefault(false)

    override fun renew() {
        memory().deleteEntry(alias)
        generate()
    }

    override fun public(): PublicKey = memory().getCertificate(alias).publicKey

    override fun discard() = memory().deleteEntry(alias)

    /** Always a new key: the challenge lives in its certificate, the old one carries a spent one. */
    override fun createWithAttestation(challenge: ByteArray): List<ByteArray> {
        val ks = memory()
        ks.deleteEntry(alias)
        generate(challenge)
        return ks.getCertificateChain(alias)?.map { it.encoded }.orEmpty()
    }

    private fun generate(challenge: ByteArray? = null, credentialOnly: Boolean = false): PrivateKey = strongBoxFirst { strongBox ->
        val gen = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE)
        val unlock = if (credentialOnly) {
            KeyProperties.AUTH_DEVICE_CREDENTIAL
        } else {
            KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL
        }
        gen.initialize(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setUserAuthenticationRequired(true)
                .setUserAuthenticationParameters(0, unlock)
                .setIsStrongBoxBacked(strongBox)
                .apply { if (challenge != null) setAttestationChallenge(challenge) }
                .build()
        )
        gen.generateKeyPair().private
    }

    private companion object {
        const val KEYSTORE = "AndroidKeyStore"
    }
}
