package ch.brickinventoryapp.share.ui

import android.content.Context
import coil3.ImageLoader
import coil3.Uri
import coil3.decode.DataSource
import coil3.decode.ImageSource
import coil3.fetch.FetchResult
import coil3.fetch.Fetcher
import coil3.fetch.SourceFetchResult
import coil3.request.Options
import coil3.request.maxBitmapSize
import coil3.serviceLoaderEnabled
import coil3.size.Size
import okio.Buffer
import java.io.IOException

/**
 * The image loader of one share for the owner's tiles and details: every address goes through [fetch], which
 * asks the share's server with the guest session and keeps the bytes in memory. No network fetcher and no disk
 * cache, so neither the account's session nor a file on the device ever sees an image of a share. [base] is the
 * address the owner's composables put in front of a server path; it comes off again before [fetch].
 * The bytes come from someone else's server: a small file may claim a huge picture, so no bitmap grows beyond
 * [GUEST_BITMAP_MAX] on a side, whatever size a composable asks for (Coil reads the bounds first and samples down).
 */
internal fun guestImageLoader(context: Context, base: String, fetch: suspend (address: String) -> ByteArray?): ImageLoader =
    ImageLoader.Builder(context)
        .serviceLoaderEnabled(false)
        .diskCache(null)
        .maxBitmapSize(Size(GUEST_BITMAP_MAX, GUEST_BITMAP_MAX))
        .components { add(GuestFetcher.Factory(base.trimEnd('/'), fetch)) }
        .build()

/** Enough for the zoomed set picture on a tablet; 16 MB as ARGB, where an unbounded 20000² would want 1.6 GB. */
internal const val GUEST_BITMAP_MAX = 2048

private class GuestFetcher(
    private val address: String,
    private val fetch: suspend (String) -> ByteArray?,
    private val options: Options,
) : Fetcher {
    override suspend fun fetch(): FetchResult {
        // An error state, as for a failed download: the owner's tile then retries and falls back to the full image.
        val bytes = fetch(address) ?: throw IOException("no image at $address")
        return SourceFetchResult(ImageSource(Buffer().write(bytes), options.fileSystem), null, DataSource.MEMORY)
    }

    class Factory(private val base: String, private val fetch: suspend (String) -> ByteArray?) : Fetcher.Factory<Uri> {
        override fun create(data: Uri, options: Options, imageLoader: ImageLoader): Fetcher {
            val text = data.toString()
            return GuestFetcher(if (text.startsWith(base)) text.removePrefix(base) else text, fetch, options)
        }
    }
}
