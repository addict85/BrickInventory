package ch.brickinventoryapp.datashare

import ch.brickinventoryapp.data.api.ShareApi
import ch.brickinventoryapp.data.client.dropConnections
import ch.brickinventoryapp.data.client.serverConnectionSpecs
import ch.brickinventoryapp.model.address.isLocalAddress
import ch.brickinventoryapp.model.trust.RequestSigner
import ch.brickinventoryapp.network.util.GuestProof
import ch.brickinventoryapp.security.SystemRoots
import ch.brickinventoryapp.security.pinKey
import ch.brickinventoryapp.security.spkiFingerprint
import ch.brickinventoryapp.security.trustJob
import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import kotlinx.serialization.json.Json
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import java.net.InetAddress
import java.net.UnknownHostException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509ExtendedTrustManager

/** One share server: its address, client and API. */
internal class ShareServer(val base: HttpUrl, val http: OkHttpClient, val api: ShareApi)

/**
 * A client per share server, apart from the account's: no ServerGuard (it would attach the account token), no
 * user CAs. With the link's fingerprint the chain must carry that root (the QR sign-in's rule, trustJob); without
 * one, the system CAs decide and the name must resolve to public addresses (PublicOnlyDns). Always https, no redirects.
 */
@Singleton
internal class ShareClients(
    private val system: () -> X509ExtendedTrustManager,
    private val json: Json,
    /** A test lets a host resolve to an address that refuses first, as ::1 does next to 127.0.0.1. */
    private val dns: Dns = Dns.SYSTEM,
) {
    @Inject constructor(json: Json) : this(SYSTEM_TRUST, json)

    private val servers = ConcurrentHashMap<Pair<String, String?>, ShareServer>()

    /** The key that signs a guest token's requests; the repository sets it, it knows which share a token is. */
    @Volatile var signerFor: (token: String) -> RequestSigner? = { null }

    /** Is [fingerprint] a root the system trusts? Such a pin only narrows what is publicly valid anyway. */
    val systemRoots: SystemRoots = SystemRoots { fingerprint -> system().acceptedIssuers.any { spkiFingerprint(it) == fingerprint } }

    fun server(host: String, fingerprint: String?): ShareServer = servers.getOrPut(host to fingerprint) {
        val base = "https://$host/".toHttpUrl()
        val system = system()
        val trust = fingerprint?.let { trustJob(system, system, checkNotNull(pinKey(base.toString())), it) } ?: system
        val http = OkHttpClient.Builder()
            .dns(if (fingerprint == null) PublicOnlyDns(dns) else dns)
            .addInterceptor(GuestProof({ token -> signerFor(token) }))
            .followRedirects(false)
            .followSslRedirects(false)
            .sslSocketFactory(SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }.socketFactory, trust)
            .connectionSpecs(serverConnectionSpecs(development = false))
            .connectTimeout(TIMEOUT_S, TimeUnit.SECONDS)
            .readTimeout(TIMEOUT_S, TimeUnit.SECONDS)
            .build()
        val api = Retrofit.Builder()
            .baseUrl(base)
            .client(http)
            .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
            .build()
            .create(ShareApi::class.java)
        ShareServer(base, http, api)
    }

    /** Forgets the client of [host] with [fingerprint] and closes its idle connections. */
    fun drop(host: String, fingerprint: String?) {
        servers.remove(host to fingerprint)?.http?.connectionPool?.let { dropConnections(it) }
    }

    private companion object {
        const val TIMEOUT_S = 20L

        val SYSTEM_TRUST: () -> X509ExtendedTrustManager = {
            TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply { init(null as java.security.KeyStore?) }
                .trustManagers.filterIsInstance<X509ExtendedTrustManager>().first()
        }
    }
}

/**
 * The link checks only what it names: a public-looking name may still resolve to the router or this device. Without
 * the link's own root (`fp`) such an answer is refused, so a link from anyone cannot aim the guest at a local
 * service through DNS. Names that are local themselves are gated before (parseShare, pinPending).
 */
internal class PublicOnlyDns(private val delegate: Dns) : Dns {
    override fun lookup(hostname: String): List<InetAddress> {
        val found = delegate.lookup(hostname)
        if (!isLocalAddress(hostname) && found.any(::isLocalAddress)) {
            throw UnknownHostException("$hostname resolves to a private address; the link must name its root (fp)")
        }
        return found
    }
}
