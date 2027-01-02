package ch.brickinventoryapp.data

import android.app.Application
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.core.data.BuildConfig
import ch.brickinventoryapp.data.cache.PreviewMemory
import ch.brickinventoryapp.data.di.NetworkModule
import ch.brickinventoryapp.data.di.storedPreviewsFirst
import ch.brickinventoryapp.data.session.ExpiredState
import ch.brickinventoryapp.data.util.AppCompatLanguage
import ch.brickinventoryapp.dataapi.session.ExpiryReason
import ch.brickinventoryapp.dataremote.client.NetworkStores
import ch.brickinventoryapp.dataremote.client.buildBaseClient
import ch.brickinventoryapp.dataremote.client.buildInterceptorClient
import ch.brickinventoryapp.dataremote.client.buildRedemptionBase
import ch.brickinventoryapp.dataremote.client.serverConnectionSpecs
import ch.brickinventoryapp.dataremote.testing.TestDevice
import ch.brickinventoryapp.dataremote.testing.testTokenStore
import ch.brickinventoryapp.dataremote.testing.testTrustCipher
import ch.brickinventoryapp.network.di.RotationReason
import ch.brickinventoryapp.network.di.ServerGuard
import ch.brickinventoryapp.network.util.ImageHostGuard
import ch.brickinventoryapp.network.util.ProofOrigin
import ch.brickinventoryapp.security.CertificateQuestion
import ch.brickinventoryapp.security.RequestKeyStore
import ch.brickinventoryapp.security.StoreCipher
import ch.brickinventoryapp.security.StoreKey
import ch.brickinventoryapp.security.TokenEncryption
import coil3.request.ImageRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import okhttp3.Call
import okhttp3.Callback
import okhttp3.ConnectionSpec
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.logging.HttpLoggingInterceptor
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.io.IOException
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * The clients to the own server, as NetworkModule builds them, against a test server: none
 * follows redirects itself (the guard does that), the image client runs via the
 * host guard, throttles without starving a tile wall and has a
 * cache from which it delivers offline; the API client has none. Coil loads
 * via exactly this image client. Under Robolectric with a real store.
 *
 * Counter-checks (Robolectric, each measured red once):
 *   A  followRedirects(false) in buildInterceptorClient turned to true → red “no server client …”
 *   image-client-without-guard      ImageHostGuard not hooked in → red “the image client talks …”
 *   image-client-without-token         the ServerGuard taken out of the image client → red “both clients …”
 *   image-client-without-fallback     the FORCE_CACHE fallback keeps throwing → red “if the server is …”
 *   coil-without-image-client          Coil without the image client's fetcher → red “Coil loads …”
 * Counter-check (run here): `if (isApiClient && BuildConfig.DEBUG)` around the recording → red
 * “both clients are logged …” (image client).
 * Counter-checks: server-tls-modern  RESTRICTED_TLS back to
 * MODERN_TLS → red “every server client …”; sign-out-tls-unrestricted  the sign-out client without
 * connectionSpecs → red, the same test.
 * Counter-checks (run here): PreviewCacheInterceptor no longer hooked in → red “… a preview comes from the preview
 * store”. PreviewCacheInterceptor behind the offline fallback stays green: the tap then catches the connection error itself.
 * Counter-check (run here): expiryReason() answering TOKEN for every code → red "a refused request proof is reported
 * as an unbound device …".
 * Counter-checks (run here): base-cached-globally  buildBaseClient() keeping its first result in a top-level var
 * → red "… each graph builds its own base"; image-own-pool  the image client with
 * `.connectionPool(ConnectionPool())` → red "every server client derives …" (image).
 * Counter-checks as patches:
 *   B  storedPreviewsFirst() always answering with the image client → red "a stored preview does not wait …"
 *   C  the SSE client without callTimeout → red "opening a stream has a limit …"
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ServerClientsTest {

    private val ctx = ApplicationProvider.getApplicationContext<Application>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val server = MockWebServer().apply { start() }

    /** Robolectric has no AndroidKeyStore; wrapping here is only for show. */
    private object PlainVault : TokenEncryption {
        override fun encrypt(plaintext: String) = plaintext
        override fun decrypt(saved: String) = saved
    }

    @After
    fun tearDown() {
        scope.cancel()
        runCatching { server.shutdown() }
    }

    private val network: NetworkStores by lazy {
        runBlocking {
            val store = PreferenceDataStoreFactory.create { File(ctx.filesDir, "clients-${System.nanoTime()}.preferences_pb") }
            val device = TestDevice(ctx, store, testTrustCipher())
            val token = testTokenStore(store, PlainVault, device, scope).also { it.waitOnStart() }
            token.saveServerUrl(server.url("/").toString())
            NetworkStores(token, device.trust, RequestKeyStore.NONE, ProofOrigin())
        }
    }

    /** One base per test, as the singleton graph holds one per process. */
    private val base: OkHttpClient by lazy { buildBaseClient(network, CertificateQuestion()) }

    private fun apiClient() = buildInterceptorClient(
        base,
        network,
        isApiClient = true,
        sessionExpired = ExpiredState(),
        ctx = ctx,
        appLanguage = AppCompatLanguage(),
    )

    private val previews = PreviewMemory({
        File(ctx.filesDir, "vorschau-clients")
    }, StoreCipher { ByteArray(32) { 2 } }, { ByteArray(32) { 12 } })

    private fun imageClient() = NetworkModule.provideImageOkHttpClient(
        ctx,
        base,
        network,
        AppCompatLanguage(),
        ExpiredState(),
        previews,
        StoreKey(File(ctx.noBackupFilesDir, "clients.schluessel"), PlainVault)
    )

    private fun sseClient() = NetworkModule.provideSseOkHttpClient(
        ctx,
        base,
        network,
        AppCompatLanguage(),
        ExpiredState(),
        object : RotationReason {
            override fun due(oldToken: String) = error("not used")
            override fun needed(oldToken: String, origin: String?, generation: Long) = error("not used")
        },
    )

    /**
     * MODERN_TLS would still offer CBC and non-forward-secret suites on TLS 1.2; the derived
     * clients (Coil, PDF, per-job sign-out) inherit the specs through newBuilder().
     */
    @Test
    fun `every server client offers only restricted TLS, plaintext only in the debug build`() {
        val clients = listOf(
            "api" to apiClient(),
            "image" to imageClient(),
            "sse" to sseClient(),
            "sign-out" to buildRedemptionBase(base)
        )
        for ((name, c) in clients) {
            assertEquals("$name: TLS specs", listOf(ConnectionSpec.RESTRICTED_TLS), c.connectionSpecs.filter { it.isTls })
            assertTrue(
                "$name: no cipher suite without forward secrecy",
                c.connectionSpecs.flatMap {
                    it.cipherSuites.orEmpty()
                }.all { "_ECDHE_" in it.javaName || it.javaName.startsWith("TLS_AES") || it.javaName.startsWith("TLS_CHACHA20") }
            )
        }
        assertEquals("release: no plaintext spec at all", listOf(ConnectionSpec.RESTRICTED_TLS), serverConnectionSpecs(development = false))
    }

    /** The base comes from the graph: whoever builds it with other stores gets another one, not the first caller's. */
    @Test
    fun `every server client derives from the injected base, and each graph builds its own base`() {
        val api = apiClient()
        for ((name, c) in listOf("api" to api, "image" to imageClient(), "sse" to sseClient(), "sign-out" to buildRedemptionBase(base))) {
            assertSame("$name: a pool of its own", base.connectionPool, c.connectionPool)
        }
        assertSame("api: a dispatcher of its own", base.dispatcher, api.dispatcher)
        val other = runBlocking {
            val store = PreferenceDataStoreFactory.create { File(ctx.filesDir, "other-${System.nanoTime()}.preferences_pb") }
            val device = TestDevice(ctx, store, testTrustCipher())
            NetworkStores(
                testTokenStore(store, PlainVault, device, scope).also { it.waitOnStart() },
                device.trust,
                RequestKeyStore.NONE,
                ProofOrigin()
            )
        }
        assertNotSame(
            "a second graph got the first one's base",
            base.connectionPool,
            buildBaseClient(other, CertificateQuestion()).connectionPool
        )
    }

    private fun fetch(client: OkHttpClient, address: String) =
        client.newCall(Request.Builder().url(address).build()).execute().use { it.code to it.body.string() }

    @Test
    fun `a refused request proof is reported as an unbound device, another 401 as expired`() = runBlocking {
        val store = PreferenceDataStoreFactory.create { File(ctx.filesDir, "unbound-${System.nanoTime()}.preferences_pb") }
        val device = TestDevice(ctx, store, testTrustCipher())
        val token = testTokenStore(store, PlainVault, device, scope).also { it.waitOnStart() }
        token.saveServerUrl(server.url("/").toString())
        token.saveAuthToken("token-brickfan")
        val signal = ExpiredState()
        val stores = NetworkStores(token, device.trust, RequestKeyStore.NONE, ProofOrigin())
        val client = buildInterceptorClient(
            buildBaseClient(stores, CertificateQuestion()),
            stores,
            isApiClient = true,
            sessionExpired = signal,
            ctx = ctx,
            appLanguage = AppCompatLanguage(),
        )
        fun refused(code: String): ExpiryReason {
            signal.acknowledge()
            // Without a device key nothing is signed, so the guard does not try a refused proof a second time.
            server.enqueue(MockResponse().setResponseCode(401).setBody("""{"success":false,"code":"$code","error":"x"}"""))
            client.newCall(Request.Builder().url(server.url("/api/v2/sets")).build()).execute().close()
            assertTrue("$code signs out", signal.expired.value)
            return signal.reason
        }
        assertEquals(ExpiryReason.DEVICE_UNBOUND, refused("request_proof_required"))
        assertEquals(ExpiryReason.TOKEN, refused("token_invalid"))
    }

    @Test
    fun `no server client follows a redirect itself`() {
        for ((name, c) in listOf("api" to apiClient(), "bild" to imageClient())) {
            assertFalse("$name: OkHttp followed redirects past the guard", c.followRedirects)
            assertFalse("$name: OkHttp followed a redirect from https to http", c.followSslRedirects)
        }
    }

    /** The ServerGuard attaches the token (ServerGuardTest); without it every image would load with 401. */
    @Test
    fun `both clients hook in the server guard`() {
        for ((name, c) in listOf("api" to apiClient(), "bild" to imageClient())) {
            assertTrue("$name: without ServerGuard no token would go along", c.interceptors.any { it is ServerGuard })
        }
    }

    /** In the debug build both are logged; without the image client its requests would be missing in logcat. */
    @Test
    fun `both clients are logged in the debug build`() {
        assertTrue("this test runs the debug variant", BuildConfig.DEBUG)
        for ((name, c) in listOf("api" to apiClient(), "bild" to imageClient())) {
            assertTrue("$name: no network recording", c.interceptors.any { it is HttpLoggingInterceptor })
        }
    }

    @Test
    fun `the image client talks only via the host guard and throttles moderately`() {
        val image = imageClient()
        assertTrue("The image client loads without host guard", image.interceptors.any { it is ImageHostGuard })
        val perHost = image.dispatcher.maxRequestsPerHost
        assertTrue("maxRequestsPerHost=$perHost is too narrow for a tile wall", perHost >= 6)
        assertTrue(
            "maxRequests=${image.dispatcher.maxRequests} is no deliberate throttling",
            image.dispatcher.maxRequests in perHost..32
        )
        assertNotNull("The image client has no cache", image.cache)
        assertNull(
            "The API client has a cache: a change could be answered from it",
            apiClient().cache
        )
    }

    @Test
    fun `if the server is unreachable, the image comes from the cache`() {
        server.enqueue(MockResponse().setHeader("Cache-Control", "max-age=0").setBody("bild-10179"))
        val image = imageClient()
        val address = server.url("/api/v2/images/set/10179-1").toString()
        assertEquals(200 to "bild-10179", fetch(image, address))
        server.shutdown()
        assertEquals("Offline the tile stays empty", 200 to "bild-10179", fetch(image, address))
    }

    @Test
    fun `if the server is unreachable and the cache empty, a preview comes from the preview store`() {
        val address = server.url("/api/v2/images/set/75192-1?thumb=1").toString()
        previews.write(address, "vorschau-75192".toByteArray())
        val image = imageClient()
        server.shutdown()
        assertEquals("Offline the tile stays empty", 200 to "vorschau-75192", fetch(image, address))
    }

    /** Six calls fill the image client's lanes; the seventh has its picture on the device. */
    @Test
    fun `a stored preview does not wait behind missing ones while the server is silent`() {
        val stored = server.url("/api/v2/images/set/75192-1?thumb=1").toString()
        previews.write(stored, "vorschau-75192".toByteArray())
        repeat(6) { server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE)) }
        val calls = storedPreviewsFirst(imageClient(), previews, network)
        val answered = LinkedBlockingQueue<String>()
        val note = object : Callback {
            override fun onFailure(call: Call, e: IOException) = Unit
            override fun onResponse(call: Call, response: Response) { response.use { answered += it.body.string() } }
        }
        val waiting = (1..6).map { calls.newCall(Request.Builder().url(server.url("/api/v2/images/set/$it-1?thumb=1")).build()) }
        try {
            waiting.forEach { it.enqueue(note) }
            calls.newCall(Request.Builder().url(stored).build()).enqueue(note)
            assertEquals("vorschau-75192", answered.poll(2, TimeUnit.SECONDS))
        } finally {
            waiting.forEach { it.cancel() }
        }
    }

    /** Lifted once the stream is open (SseStreamTest); without it a silent server kept the check display turning. */
    @Test
    fun `opening a stream has a limit, the open stream none`() {
        assertTrue("limit ${sseClient().callTimeoutMillis} ms", sseClient().callTimeoutMillis in 1..30_000)
        assertEquals(0, sseClient().readTimeoutMillis)
    }

    @Test
    fun `Coil loads via the image client and creates no own disk cache`() {
        server.enqueue(MockResponse().setBody("kein Bild"))
        val loader = NetworkModule.provideImageLoader(ctx, imageClient(), previews, network)
        assertNull("Coil would hold the same bytes once more, in plaintext", loader.diskCache)
        runBlocking { loader.execute(ImageRequest.Builder(ctx).data(server.url("/api/v2/images/set/1-1").toString()).build()) }
        val request = server.takeRequest(5, TimeUnit.SECONDS)
        assertNotNull("Coil requested nothing", request)
        assertNotNull("The request did not go through the image client's guard", request!!.getHeader("X-App-Api"))
    }
}
