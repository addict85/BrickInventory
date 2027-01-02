package ch.brickinventoryapp.datashare

import ch.brickinventoryapp.dataremote.api.ShareApi
import ch.brickinventoryapp.dataremote.client.dropConnections
import ch.brickinventoryapp.dataremote.client.serverConnectionSpecs
import ch.brickinventoryapp.dataremote.di.BaseClient
import ch.brickinventoryapp.model.address.isLocalAddress
import ch.brickinventoryapp.model.trust.RequestSigner
import ch.brickinventoryapp.network.util.GuestProof
import ch.brickinventoryapp.security.SystemRoots
import ch.brickinventoryapp.security.pinKey
import ch.brickinventoryapp.security.spkiFingerprint
import ch.brickinventoryapp.security.trustJob
import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import kotlinx.serialization.json.Json
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.ResponseBody.Companion.asResponseBody
import okio.Buffer
import okio.ForwardingSource
import okio.buffer
import retrofit2.Invocation
import retrofit2.Retrofit
import retrofit2.http.Streaming
import java.io.IOException
import java.net.InetAddress
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509ExtendedTrustManager

/** One share server: its address, client and API; [pdfs] is the same API with the time a large file needs. */
internal class ShareServer(val base: HttpUrl, val http: OkHttpClient, val api: ShareApi, val pdfs: ShareApi)

/**
 * A client per share server, apart from the account's: no ServerGuard (it would attach the account token), no
 * user CAs. With the link's fingerprint the chain must carry that root (the QR sign-in's rule, trustJob); without
 * one, the system CAs decide and the name must resolve to public addresses (PublicOnlyDns). Always https, no redirects.
 * All of them derive from one share base (one pool, one dispatcher), and only the last [MAX_SERVERS] stay held.
 */
@Singleton
internal class ShareClients(
    private val system: () -> X509ExtendedTrustManager,
    private val json: Json,
    /** A test lets a host resolve to an address that refuses first, as ::1 does next to 127.0.0.1. */
    private val dns: Dns = Dns.SYSTEM,
    /** The app's base client; only its settings and threads are shared, never its trust or interceptors. */
    base: () -> OkHttpClient = { OkHttpClient() },
) {
    @Inject constructor(json: Json, @BaseClient base: dagger.Lazy<OkHttpClient>) : this(SYSTEM_TRUST, json, base = { base.get() })

    /** Which clients exist and which was used last: the least recently used one goes beyond [MAX_SERVERS]. */
    private val servers = object : LinkedHashMap<Pair<String, String?>, ShareServer>(MAX_SERVERS, LOAD_FACTOR, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Pair<String, String?>, ShareServer>) = size > MAX_SERVERS
    }

    /**
     * Its own pool and dispatcher, shared by every share host: a server switch cancels the account's dispatcher, and
     * drop() may close idle share connections without touching the account's. The interceptors are cleared, a share
     * request must carry nothing of the account path but the guest proof.
     */
    private val shareBase: OkHttpClient by lazy {
        base().newBuilder()
            .apply {
                interceptors().clear()
                networkInterceptors().clear()
            }
            .connectionPool(ConnectionPool())
            .dispatcher(Dispatcher())
            .addInterceptor(ShortAnswers)
            .addInterceptor(GuestProof({ token -> signerFor(token) }))
            .followRedirects(false)
            .followSslRedirects(false)
            .connectionSpecs(serverConnectionSpecs(development = false))
            .connectTimeout(TIMEOUT_S, TimeUnit.SECONDS)
            .readTimeout(TIMEOUT_S, TimeUnit.SECONDS)
            // A server that drips a byte now and then never runs into the read timeout.
            .callTimeout(CALL_S, TimeUnit.SECONDS)
            .build()
    }

    /** The key that signs a guest token's requests; the repository sets it, it knows which share a token is. */
    @Volatile var signerFor: (token: String) -> RequestSigner? = { null }

    /** Is [fingerprint] a root the system trusts? Such a pin only narrows what is publicly valid anyway. */
    val systemRoots: SystemRoots = SystemRoots { fingerprint -> system().acceptedIssuers.any { spkiFingerprint(it) == fingerprint } }

    fun server(host: String, fingerprint: String?): ShareServer = synchronized(servers) {
        servers.getOrPut(host to fingerprint) { build(host, fingerprint) }
    }

    // The trust stays per host: the TLS context is part of OkHttp's connection address, so a pooled connection
    // made under one host's pin is never handed to another host's client.
    private fun build(host: String, fingerprint: String?): ShareServer {
        val base = "https://$host/".toHttpUrl()
        val system = system()
        val trust = fingerprint?.let { trustJob(system, system, checkNotNull(pinKey(base.toString())), it) } ?: system
        val http = shareBase.newBuilder()
            .dns(if (fingerprint == null) PublicOnlyDns(dns) else dns)
            .sslSocketFactory(SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }.socketFactory, trust)
            .build()
        return ShareServer(base, http, api(base, http), api(base, http.newBuilder().callTimeout(PDF_MINUTES, TimeUnit.MINUTES).build()))
    }

    private fun api(base: HttpUrl, http: OkHttpClient): ShareApi = Retrofit.Builder()
        .baseUrl(base)
        .client(http)
        .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
        .build()
        .create(ShareApi::class.java)

    /** Forgets the client of [host] with [fingerprint] and closes the idle share connections. */
    fun drop(host: String, fingerprint: String?) {
        synchronized(servers) { servers.remove(host to fingerprint) }?.http?.connectionPool?.let { dropConnections(it) }
    }

    internal companion object {
        private const val TIMEOUT_S = 20L
        private const val CALL_S = 60L
        private const val PDF_MINUTES = 15L
        private const val LOAD_FACTOR = 0.75f

        /** More share servers than one person follows at once; an evicted one is rebuilt on its next request. */
        const val MAX_SERVERS = 16

        private val SYSTEM_TRUST: () -> X509ExtendedTrustManager = {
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

/**
 * Someone else's server must not fill the app's memory: a list, an error or a picture longer than [MAX_ANSWER_BYTES]
 * ends as a network failure. Counted after unpacking, as a small compressed answer can grow without end. The PDF
 * routes stream their file and carry a limit of their own (readPdfIntoMemory).
 */
internal object ShortAnswers : Interceptor {
    const val MAX_ANSWER_BYTES: Long = 16L * 1024 * 1024

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val answer = chain.proceed(request)
        val streamed = request.tag(Invocation::class.java)?.method()?.isAnnotationPresent(Streaming::class.java) == true
        if (streamed && answer.isSuccessful) return answer
        val body = answer.body
        val short = object : ForwardingSource(body.source()) {
            private var read = 0L

            override fun read(sink: Buffer, byteCount: Long): Long {
                val n = super.read(sink, byteCount)
                if (n > 0) read += n
                if (read > MAX_ANSWER_BYTES) throw IOException("answer of a share server is longer than $MAX_ANSWER_BYTES bytes")
                return n
            }
        }
        return answer.newBuilder().body(short.buffer().asResponseBody(body.contentType(), body.contentLength())).build()
    }
}
