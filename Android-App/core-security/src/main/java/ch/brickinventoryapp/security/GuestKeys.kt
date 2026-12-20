package ch.brickinventoryapp.security

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import ch.brickinventoryapp.model.trust.RequestSigner
import java.security.GeneralSecurityException
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.ProviderException
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/**
 * One signing key per confirmed share (server: share_sessions.request_key): a guest token copied off the device
 * opens nothing without it. No attestation, since whoever holds the mailed code can confirm anyway; the key only
 * ties the session to the device that confirmed it.
 */
public interface GuestKeys {
    /** A new key under [id]; its public half as SPKI DER, or null where the device makes none (then unbound). */
    public fun create(id: String): ByteArray?

    /** Signs with the key under [id]; null without one, and the request then goes out unsigned. */
    public fun signer(id: String): RequestSigner

    public fun discard(id: String)

    public companion object {
        /** Makes no key: a share confirmed with it stays unbound, as with an older app. */
        public val NONE: GuestKeys = object : GuestKeys {
            override fun create(id: String): ByteArray? = null
            override fun signer(id: String): RequestSigner = RequestSigner { null }
            override fun discard(id: String) = Unit
        }
    }
}

/**
 * In the TEE like the request key and for the same reason without an unlock requirement: a share's pictures load
 * in lists that may outlive the screen lock by a moment. A failing keystore signs nothing; the server then asks
 * the guest to open the link again.
 */
internal class KeystoreGuestKeys : GuestKeys {
    private fun keystore() = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    override fun create(id: String): ByteArray? = try {
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE).apply {
            initialize(
                KeyGenParameterSpec.Builder(PREFIX + id, KeyProperties.PURPOSE_SIGN)
                    .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .build()
            )
        }.generateKeyPair().public.encoded
    } catch (_: GeneralSecurityException) {
        null
    } catch (_: ProviderException) {
        null
    }

    override fun signer(id: String): RequestSigner = RequestSigner { message ->
        try {
            (keystore().getKey(PREFIX + id, null) as? PrivateKey)?.let {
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
    }

    // A key the keystore cannot delete signs for a record that no longer exists; nothing to tell the user.
    override fun discard(id: String) {
        val _ = runCatching { keystore().deleteEntry(PREFIX + id) }
    }

    private companion object {
        const val KEYSTORE = "AndroidKeyStore"
        const val PREFIX = "guest_request_"
        const val SCHEME = "SHA256withECDSA"
    }
}
