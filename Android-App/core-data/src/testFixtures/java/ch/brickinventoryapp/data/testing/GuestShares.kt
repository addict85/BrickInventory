package ch.brickinventoryapp.data.testing

import android.content.Context
import ch.brickinventoryapp.data.share.GuestShareStore
import ch.brickinventoryapp.data.share.ShareClients
import ch.brickinventoryapp.data.share.ShareRepositoryImpl
import ch.brickinventoryapp.dataapi.session.Credentials
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.security.GuestKeys
import ch.brickinventoryapp.security.TokenEncryption
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import java.security.KeyFactory
import java.security.KeyStore
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Base64
import javax.inject.Provider
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509ExtendedTrustManager

/**
 * A home server's own CA and its `localhost` certificate (the fixed pair of OldServerPinTest): a share's server in a
 * test answers over TLS, as the guest client accepts nothing else.
 */
object ShareTls {
    const val CADDY_ROOT = "MIIBlTCCATugAwIBAgIUWfsD4SFXkS/uYDWYXA+OWZbAS0owCgYIKoZIzj0EAwIwFzEVMBMGA1UEAwwMQ2FkZHkgV3VyemVsMCAXDTI2MTAzMDIyMjg0NFoYDzIxMjYxMDA2MjIyODQ0WjAXMRUwEwYDVQQDDAxDYWRkeSBXdXJ6ZWwwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAASudcnAk+7NFzlNgXJlzLpv1WNLgSrYkYdxzHKOI9CAGktSDWCmqhJfXKbJezy/XJtJhb8No+g98CcCX+K4RZ7wo2MwYTAdBgNVHQ4EFgQULpDKa+iFWhIS/Vl4s94pdZYH43QwHwYDVR0jBBgwFoAULpDKa+iFWhIS/Vl4s94pdZYH43QwDwYDVR0TAQH/BAUwAwEB/zAOBgNVHQ8BAf8EBAMCAQYwCgYIKoZIzj0EAwIDSAAwRQIgDuvgqOOE7zjj0LE3ZMADdJ6CbM9zLc9uZyPLXQIcJ24CIQDvseM//f4Ymtat2eDiE0guayf6MFBXQwVmUEAs/h5jsA=="
    const val ROOT_SHEET = "MIIBwjCCAWigAwIBAgIUJ5bQK16akXTtVJGiddkeeCeimhAwCgYIKoZIzj0EAwIwFzEVMBMGA1UEAwwMQ2FkZHkgV3VyemVsMCAXDTI2MTAzMDIyMjg0NFoYDzIxMjYxMDA2MjIyODQ0WjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAQkCXdFDKqjNGrBKlNNRxL4eL+CDWRzYEeNTxLPedxdqAmZELd0QILkTpIU3gnrMSNC92sr9JqJMj6bI6rbtqwHo4GSMIGPMAwGA1UdEwEB/wQCMAAwDgYDVR0PAQH/BAQDAgeAMBMGA1UdJQQMMAoGCCsGAQUFBwMBMBoGA1UdEQQTMBGCCWxvY2FsaG9zdIcEfwAAATAdBgNVHQ4EFgQUAZczQX6xjqiWuzi8ceAiL8aMRSgwHwYDVR0jBBgwFoAULpDKa+iFWhIS/Vl4s94pdZYH43QwCgYIKoZIzj0EAwIDSAAwRQIhAIDDuQsj3wEuClpl1bZMDbJQ1fnXG3pDWbfkcK9Nbkj1AiAoe+I71U9V5jog/wz5Y5bOc2YbEAw1q+grLMsqMP1jUA=="
    const val ROOT_SHEET_KEY = "MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgqZs7tPJIE6CpMc2pY0PdwG3yxUHoNpKYXMHNMTymB+KhRANCAAQkCXdFDKqjNGrBKlNNRxL4eL+CDWRzYEeNTxLPedxdqAmZELd0QILkTpIU3gnrMSNC92sr9JqJMj6bI6rbtqwH"
    private val PW = "test".toCharArray()

    fun cert(b64: String): X509Certificate = CertificateFactory.getInstance("X.509")
        .generateCertificate(Base64.getDecoder().decode(b64).inputStream()) as X509Certificate

    fun trusting(root: String): X509ExtendedTrustManager {
        val ks = KeyStore.getInstance("PKCS12").apply { load(null) }
        ks.setCertificateEntry("w", cert(root))
        return TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
            .apply { init(ks) }.trustManagers.filterIsInstance<X509ExtendedTrustManager>().first()
    }

    /** The server side: the `localhost` certificate with its chain up to [CADDY_ROOT]. */
    fun serverSockets(): SSLSocketFactory {
        val ks = KeyStore.getInstance("PKCS12").apply { load(null) }
        val key = KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(Base64.getDecoder().decode(ROOT_SHEET_KEY)))
        ks.setKeyEntry("k", key, PW, arrayOf(cert(ROOT_SHEET), cert(CADDY_ROOT)))
        val kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply { init(ks, PW) }
        return SSLContext.getInstance("TLS").apply { init(kmf.keyManagers, null, null) }.socketFactory
    }
}

/** Reversible, but never the plaintext: a reader of the preferences file must not find the token. */
private val testVault = object : TokenEncryption {
    override fun encrypt(plaintext: String) = "v1:" + Base64.getEncoder().encodeToString(plaintext.reversed().toByteArray())
    override fun decrypt(saved: String) = String(Base64.getDecoder().decode(saved.removePrefix("v1:"))).reversed()
}

/** No account signed in: every share counts as a foreign server. */
val NO_ACCOUNT: Provider<Credentials> = Provider {
    object : Credentials {
        override suspend fun serverUrlNow() = ""
        override suspend fun tokenNow() = ""
    }
}

/** The guest's repository and content as the app builds them, trusting [ShareTls.CADDY_ROOT] as the system would. */
fun testShares(ctx: Context, scope: CoroutineScope): Pair<ShareRepository, SharedContent> {
    val lockWipe = LockWipe()
    val repo = ShareRepositoryImpl(
        GuestShareStore(ctx, testVault, BrickJson, lockWipe),
        ShareClients({ ShareTls.trusting(ShareTls.CADDY_ROOT) }, BrickJson),
        Dispatchers.IO,
        scope,
        lockWipe,
        GuestKeys.NONE,
        NO_ACCOUNT,
    )
    return repo to repo
}
