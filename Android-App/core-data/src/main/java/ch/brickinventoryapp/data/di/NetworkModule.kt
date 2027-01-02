package ch.brickinventoryapp.data.di

import ch.brickinventoryapp.data.LegacyNames
import ch.brickinventoryapp.data.cache.OfflineCacheFallback
import ch.brickinventoryapp.data.cache.PreviewCacheInterceptor
import ch.brickinventoryapp.data.cache.PreviewMemory
import ch.brickinventoryapp.data.cache.PreviewRefresh
import ch.brickinventoryapp.dataapi.session.SessionExpiredSignal
import ch.brickinventoryapp.dataremote.client.NetworkStores
import ch.brickinventoryapp.dataremote.client.buildInterceptorClient
import ch.brickinventoryapp.dataremote.client.followsTheServer
import ch.brickinventoryapp.dataremote.di.BaseClient
import ch.brickinventoryapp.network.di.RotationReason
import ch.brickinventoryapp.network.util.ImageHostGuard
import ch.brickinventoryapp.network.util.NetworkPolicy
import ch.brickinventoryapp.network.util.isOwnImageServer
import ch.brickinventoryapp.resources.LocalizedLanguage
import ch.brickinventoryapp.security.EncryptedFileSystem
import ch.brickinventoryapp.security.StoreCipher
import ch.brickinventoryapp.security.StoreKey
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import okhttp3.Call
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okio.Path.Companion.toOkioPath
import java.util.concurrent.TimeUnit
import javax.inject.Singleton

/**
 * The clients core-data builds on core-data-remote's base: images with their caches, and the event stream. The
 * base, API and swap clients and Retrofit lie in core-data-remote (RemoteNetworkModule).
 */
@Module
@InstallIn(SingletonComponent::class)
internal object NetworkModule {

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
    ): OkHttpClient {
        val refresh = PreviewRefresh()
        return buildInterceptorClient(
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
            .addInterceptor(PreviewCacheInterceptor(preview, refresh::request))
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
            // The same way out for thumbnails renewed behind the screen, on their own few connections.
            .also { images ->
                refresh.client = images.newBuilder().dispatcher(refresh.dispatcher).build().also { followsTheServer(prefs, it) }
            }
    }

    /**
     * One ImageLoader for the whole runtime: built in the activity, a second one arose
     * on the same disk cache with every rotation, and the memory cache was
     * empty.
     */
    @Provides
    @Singleton
    fun provideImageLoader(
        @dagger.hilt.android.qualifiers.ApplicationContext context: android.content.Context,
        @ImageClient client: OkHttpClient,
        preview: PreviewMemory,
        prefs: NetworkStores,
    ): coil3.ImageLoader =
        coil3.ImageLoader.Builder(context)
            // ── In Coil 3 the network is a separate component ──
            //
            // Without this fetcher Coil 3 silently loads no images. OkHttpNetworkFetcherFactory(Call.Factory)
            // is a free function; `OkHttpNetworkFetcher.factory` is only the Java view. Via the client,
            // authentication, timeouts and the offline fallback hang on the image path.
            .components { add(coil3.network.okhttp.OkHttpNetworkFetcherFactory(storedPreviewsFirst(client, preview, prefs))) }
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
     * so that the open stream connection is not cut after 60s. The call limit
     * ends with the response headers (EventSource lifts it on opening): it is for a server that never answers.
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
        swapping: RotationReason,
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
            .callTimeout(STREAM_OPENS_WITHIN_S, TimeUnit.SECONDS)
            .pingInterval(20, TimeUnit.SECONDS)
            .build()

    // No unqualified OkHttpClient binding: it silently delivered the api client
    // to the image and SSE paths too. Whoever needs a client names @ApiClient,
    // @ImageClient or @SseClient.
}

private const val STREAM_OPENS_WITHIN_S = 30L

/**
 * A stored thumbnail is answered from the device, but only once its call runs: behind six missing ones it waited out
 * the silence of a server that is out of reach. Calls for stored ones get a queue of their own; they meet the network
 * only if the file cannot be read.
 */
internal fun storedPreviewsFirst(client: OkHttpClient, preview: PreviewMemory, prefs: NetworkStores): Call.Factory {
    val stored = client.newBuilder().dispatcher(Dispatcher()).build().also { followsTheServer(prefs, it) }
    return Call.Factory { request ->
        val address = request.url.toString()
        val lane = if (preview.isPreview(address) && preview.has(address)) stored else client
        lane.newCall(request)
    }
}
