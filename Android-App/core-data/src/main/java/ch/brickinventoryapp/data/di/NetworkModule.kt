package ch.brickinventoryapp.data.di

import ch.brickinventoryapp.data.LegacyNames
import ch.brickinventoryapp.data.api.RotationApi
import ch.brickinventoryapp.data.cache.OfflineCacheFallback
import ch.brickinventoryapp.data.cache.PreviewCacheInterceptor
import ch.brickinventoryapp.data.cache.PreviewMemory
import ch.brickinventoryapp.data.client.NetworkStores
import ch.brickinventoryapp.data.client.buildBaseClient
import ch.brickinventoryapp.data.client.buildInterceptorClient
import ch.brickinventoryapp.data.client.buildRedemptionBase
import ch.brickinventoryapp.data.client.dropConnections
import ch.brickinventoryapp.data.client.followsTheServer
import ch.brickinventoryapp.data.client.jobTrustFactory
import ch.brickinventoryapp.data.client.systemRoots
import ch.brickinventoryapp.data.redemption.Redeemer
import ch.brickinventoryapp.data.token.TokenSwap
import ch.brickinventoryapp.dataapi.device.ConnectionDrop
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.session.PasswordRequired
import ch.brickinventoryapp.dataapi.session.RightsSignal
import ch.brickinventoryapp.dataapi.session.SecondFactorRequired
import ch.brickinventoryapp.dataapi.session.SessionExpiredSignal
import ch.brickinventoryapp.network.di.PLACEHOLDER_BASE
import ch.brickinventoryapp.network.util.ImageHostGuard
import ch.brickinventoryapp.network.util.NetworkPolicy
import ch.brickinventoryapp.network.util.isOwnImageServer
import ch.brickinventoryapp.resources.LocalizedLanguage
import ch.brickinventoryapp.security.CertificateQuestion
import ch.brickinventoryapp.security.EncryptedFileSystem
import ch.brickinventoryapp.security.StoreCipher
import ch.brickinventoryapp.security.StoreKey
import ch.brickinventoryapp.security.SystemRoots
import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.serialization.json.Json
import okhttp3.Dispatcher
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okio.Path.Companion.toOkioPath
import retrofit2.Retrofit
import java.util.concurrent.TimeUnit
import javax.inject.Singleton

/** OkHttp clients, image loader and Retrofit — everything that goes over the network. */
@Module
@InstallIn(SingletonComponent::class)
internal object NetworkModule {

    /** The shared base: built once from the injected stores, never cached outside the graph. */
    @Provides
    @Singleton
    @BaseClient
    fun provideBaseOkHttpClient(prefs: NetworkStores, question: CertificateQuestion): OkHttpClient =
        buildBaseClient(prefs, question)

    @Provides
    @Singleton
    @ApiClient
    fun provideApiOkHttpClient(
        @dagger.hilt.android.qualifiers.ApplicationContext context: android.content.Context,
        @BaseClient base: OkHttpClient,
        prefs: NetworkStores,
        appLanguage: LocalizedLanguage,
        sessionExpired: SessionExpiredSignal,
        messages: MessageChannel,
        swapping: TokenSwap,
        rights: RightsSignal,
        required: PasswordRequired,
        factorRequired: SecondFactorRequired,
    ): OkHttpClient =
        buildInterceptorClient(
            base, prefs, isApiClient = true, sessionExpired = sessionExpired, ctx = context, appLanguage = appLanguage,
            messages = messages, rotation = swapping, rights = rights, required = required,
            factorRequired = factorRequired
        )

    /**
     * The same guard, trust and headers as the API client, but no rotation reason: the swap is what that reason
     * calls, so the swap's own client must not depend on it. The guard never rotates on this path anyway.
     */
    @Provides
    @Singleton
    @RotationClient
    fun provideRotationOkHttpClient(
        @dagger.hilt.android.qualifiers.ApplicationContext context: android.content.Context,
        @BaseClient base: OkHttpClient,
        prefs: NetworkStores,
        appLanguage: LocalizedLanguage,
        sessionExpired: SessionExpiredSignal,
        rights: RightsSignal,
        required: PasswordRequired,
        factorRequired: SecondFactorRequired,
    ): OkHttpClient =
        buildInterceptorClient(
            base, prefs, isApiClient = true, sessionExpired = sessionExpired, ctx = context, appLanguage = appLanguage,
            rights = rights, required = required, factorRequired = factorRequired
        )

    @Provides
    @Singleton
    fun provideRotationApi(json: Json, @RotationClient client: OkHttpClient): RotationApi =
        Retrofit.Builder()
            .baseUrl(PLACEHOLDER_BASE)
            .client(client)
            .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
            .build()
            .create(RotationApi::class.java)

    @Provides
    @Singleton
    @ImageClient
    fun provideImageOkHttpClient(
        // Context for the HTTP cache below — the same notation
        // as for provideImageLoader in this file.
        @dagger.hilt.android.qualifiers.ApplicationContext context: android.content.Context,
        @BaseClient base: OkHttpClient,
        prefs: NetworkStores,
        appLanguage: LocalizedLanguage,
        sessionExpired: SessionExpiredSignal,
        preview: PreviewMemory,
        store: StoreKey,
    ): OkHttpClient =
        buildInterceptorClient(
            base,
            prefs,
            isApiClient = false,
            sessionExpired = sessionExpired,
            ctx = context,
            appLanguage = appLanguage,
        )
            .newBuilder()
            // ── Persistent store of the thumbnails ──
            //
            // First in the chain so that the tap sees the end result — the offline fallback below is the
            // inner one. It complements the LRU cache under `cacheDir`, which Android may empty at any time;
            // this store lies under `filesDir` and only cleans up itself (PreviewMemory).
            .addInterceptor(PreviewCacheInterceptor(preview))
            // Only the own server (util/ImageHosts.kt); redirects are checked by
            // the guard itself, OkHttp would otherwise follow them past it.
            .addInterceptor(
                ImageHostGuard(
                    ownServer = { url ->
                        isOwnImageServer(url, prefs.token.serverUrlState.value ?: "", NetworkPolicy.development)
                    },
                    basePath = { NetworkPolicy.basePath(prefs.token.serverUrlState.value.orEmpty()).orEmpty() },
                )
            )
            .followRedirects(false)
            // Throttle image downloads, but not so tightly that tiles starve: this is
            // the app's one ImageLoader. With 3 connections per host tiles waited, Coil
            // cancelled them while scrolling past, and they stayed empty. 6 per host, 12 total
            // protects the API requests and leaves a wall of tiles enough slots.
            .dispatcher(
                Dispatcher().apply {
                    maxRequests = 12
                    maxRequestsPerHost = 6
                }
            )
            // HTTP cache for full-resolution images: conditional requests and the offline fallback
            // need ETag and expiry date. Thumbnails never land here (no-store), only in the preview
            // store, so no image lies on disk twice. Encrypted like stock and responses, because the
            // images show which sets someone owns.
            .cache(
                context.cacheDir.resolve("image_http_cache").toOkioPath().let { folder ->
                    okhttp3.Cache(
                        EncryptedFileSystem(
                            okio.FileSystem.SYSTEM,
                            StoreCipher { store.forTarget(LegacyNames.IMAGES_PURPOSE) },
                            LegacyNames.IMAGES_PURPOSE,
                            EncryptedFileSystem.Jitter(folder) { store.forTarget(LegacyNames.FILE_NAMES_PURPOSE) }
                        ),
                        folder,
                        50L * 1024 * 1024,
                    )
                }
            )
            // Innermost: it must see the network error itself, before the preview store does.
            .addInterceptor(OfflineCacheFallback)
            .build()
            // Own dispatcher: the cancellation on server switch must know it specifically.
            .also { followsTheServer(prefs, it) }

    /**
     * One ImageLoader for the whole runtime: built in the activity, a second one arose
     * on the same disk cache with every rotation, and the memory cache was
     * empty.
     */
    @Provides
    @Singleton
    fun provideImageLoader(
        @dagger.hilt.android.qualifiers.ApplicationContext context: android.content.Context,
        @ImageClient client: OkHttpClient
    ): coil3.ImageLoader =
        coil3.ImageLoader.Builder(context)
            // ── In Coil 3 the network is a separate component ──
            //
            // Without this fetcher Coil 3 silently loads no images. OkHttpNetworkFetcherFactory(Call.Factory)
            // is a free function; `OkHttpNetworkFetcher.factory` is only the Java view. Via the client,
            // authentication, timeouts and the offline fallback hang on the image path.
            .components { add(coil3.network.okhttp.OkHttpNetworkFetcherFactory(client)) }
            .memoryCache {
                // Builder() without Context in Coil 3; the context moves to
                // maxSizePercent, because only there the device's memory
                // is needed.
                coil3.memory.MemoryCache.Builder()
                    .maxSizePercent(context, 0.15) // 15 % of the app memory
                    .build()
            }
            // No own disk cache: it would hold the same bytes as the client's HTTP cache,
            // but in plaintext. Without this line Coil 3 created its own.
            .diskCache { null }
            // Respecting cache headers (a wrong image should be renewable from the server)
            // is no longer a setting in Coil 3: the only CacheStrategy, DEFAULT, is
            // the default of the factory above. Whether in detail it behaves like
            // respectCacheHeaders(true) can only be checked on a device.
            .build()

    /**
     * Separate client for server-sent events: readTimeout = 0 (infinite),
     * so that the open stream connection is not cut after 60s.
     * pingInterval keeps the connection alive through NAT/proxies.
     */
    @Provides
    @Singleton
    @SseClient
    fun provideSseOkHttpClient(
        @dagger.hilt.android.qualifiers.ApplicationContext context: android.content.Context,
        @BaseClient base: OkHttpClient,
        prefs: NetworkStores,
        appLanguage: LocalizedLanguage,
        sessionExpired: SessionExpiredSignal,
        swapping: TokenSwap,
    ): OkHttpClient =
        buildInterceptorClient(
            base,
            prefs,
            isApiClient = true,
            sessionExpired = sessionExpired,
            ctx = context,
            appLanguage = appLanguage,
            rotation = swapping
        )
            .newBuilder()
            .readTimeout(0, TimeUnit.SECONDS)
            .pingInterval(20, TimeUnit.SECONDS)
            .build()

    /** For sign-outs that only reach the server later (data/redemption/Redemption.kt). */
    @Provides
    @Singleton
    fun provideRedeemer(
        @BaseClient base: OkHttpClient,
        prefs: NetworkStores,
    ): Redeemer =
        Redeemer(
            buildRedemptionBase(base),
            NetworkPolicy.development,
            trustFor = jobTrustFactory(prefs.trust)
        )

    /** For the QR sign-in: an `fp` on a system root applies without typing. */
    @Provides
    @Singleton
    fun provideSystemRoots(): SystemRoots = systemRoots()

    // No unqualified OkHttpClient binding: it silently delivered the api client
    // to the image and SSE paths too. Whoever needs a client names @ApiClient,
    // @ImageClient or @SseClient.

    /** After a change of trust: open connections carried the old one. */
    @Provides
    fun provideConnectionDrop(@ApiClient client: OkHttpClient, @RotationClient rotation: OkHttpClient): ConnectionDrop =
        ConnectionDrop { dropConnections(client.connectionPool, rotation.connectionPool) }

    @Provides
    @Singleton
    fun provideRetrofit(json: Json, @ApiClient client: OkHttpClient): Retrofit =
        Retrofit.Builder()
            .baseUrl("http://localhost:3000/")
            .client(client)
            .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
            .build()
}
