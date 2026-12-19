package ch.brickinventoryapp.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.vectorResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.resources.R
import coil3.ImageLoader
import coil3.compose.AsyncImage
import coil3.compose.AsyncImagePainter
import coil3.network.HttpException
import coil3.request.ImageRequest
import coil3.request.crossfade
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The request for [url], built once per address: a new ImageRequest on every recomposition is a new model to
 * Coil, which then compares and may restart the load of every tile while a grid scrolls.
 */
@Composable
public fun rememberImageRequest(url: String?, crossfade: Boolean = !movementReduced()): ImageRequest? {
    val ctx = LocalContext.current
    return remember(url, crossfade, ctx) { url?.let { ImageRequest.Builder(ctx).data(it).crossfade(crossfade).build() } }
}

/** Test tag of the placeholder image — UI tests use it to count empty image areas. */
public const val IMAGE_FALLBACK: String = "bild-ersatz"

/**
 * Every image area of a set, part or figure. As long as the image is loading, missing or never arrives, the
 * same placeholder sits below it (brick silhouette on surfaceContainer): an empty white area in the gallery
 * and detail looked like an error in the app, and every spot had its own placeholder.
 */
@Composable
public fun ProductImage(
    model: Any?,
    imageLoader: ImageLoader,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Fit,
    fallbackSize: Dp = 40.dp,
    onState: ((AsyncImagePainter.State) -> Unit)? = null,
    /**
     * The whole area as the image background (tiles): product images sit on white, and with a
     * white background their edge blends into the surface instead of standing as a box in the
     * card. In the dark theme the area carries the theme's dark tone.
     */
    imageBackground: Boolean = false,
    /** Padding of the image to the edge of its area; the background reaches to the edge. */
    innerGap: Dp = 0.dp,
    /**
     * Ask once more, [RETRY_AFTER_ERROR_MS] after the first error, before [onState] sees it: right after a set is
     * entered the server often has not written the file yet, and Coil never retries a failed request itself.
     */
    retryAfterError: Boolean = false,
) {
    // Keyed on the target, not the request: a freshly built ImageRequest per
    // composition would otherwise reset the state constantly.
    val target = (model as? ImageRequest)?.data ?: model
    var loaded by remember(target) { mutableStateOf(false) }
    // A new attempt rebuilds the AsyncImage: Coil never asks again for a request that failed.
    var attempt by remember(target) { mutableIntStateOf(0) }
    var retried by remember(target) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val dark = MaterialTheme.colorScheme.surface.luminance() < 0.5f
    // In the dark theme a dark surface from the theme instead of muted white: a light-gray
    // area across the whole tile glared and looked the same in every dark theme.
    val reason = when {
        !imageBackground || !loaded -> Modifier
        dark -> Modifier.background(MaterialTheme.colorScheme.surfaceContainerHighest)
        else -> Modifier.background(IMAGE_BACKGROUND)
    }
    Box(modifier.then(reason), contentAlignment = Alignment.Center) {
        if (!loaded) ImageFallback(Modifier.matchParentSize(), fallbackSize)
        if (model != null) {
            key(attempt) {
                AsyncImage(
                    model = model,
                    imageLoader = imageLoader,
                    contentDescription = contentDescription,
                    modifier = Modifier.matchParentSize().padding(innerGap),
                    contentScale = contentScale,
                    // In the dark theme, the overlay only dims the pixels themselves; a rectangle on top
                    // also darkened the area around a cut-out image.
                    colorFilter = if (dark) DAMPING_DARK else null,
                    onState = { st ->
                        loaded = st is AsyncImagePainter.State.Success
                        // Throttled by the server: wait as asked and try the same address again. Passed on,
                        // the caller fell back to the full resolution, which the same budget refuses, and
                        // the tile stayed empty until it was scrolled away. Any other error waits
                        // one short retry if the caller asked for it (retryAfterError).
                        val error = (st as? AsyncImagePainter.State.Error)?.result?.throwable
                        val throttled = error?.let(::throttledFor)
                        val once = error != null && throttled == null && retryAfterError && !retried
                        if (once) retried = true
                        val wait = throttled ?: RETRY_AFTER_ERROR_MS.takeIf { once }
                        if (wait != null) {
                            scope.launch {
                                delay(wait)
                                attempt++
                            }
                        } else {
                            onState?.invoke(st)
                        }
                    },
                )
            }
        }
    }
}

/**
 * How long the server asked to wait (429, or 503 with Retry-After), in ms; null for any other error.
 * At least [THROTTLE_MIN_MS] so a „0“ does not turn into a loop, at most [THROTTLE_MAX_MS] while the tile is on screen.
 */
internal fun throttledFor(error: Throwable): Long? {
    val response = (error as? HttpException)?.response ?: return null
    if (response.code != HTTP_TOO_MANY && response.code != HTTP_UNAVAILABLE) return null
    val seconds = response.headers["Retry-After"]?.trim()?.toLongOrNull()
    val ms = seconds?.times(1000) ?: if (response.code == HTTP_TOO_MANY) THROTTLE_DEFAULT_MS else return null
    return ms.coerceIn(THROTTLE_MIN_MS, THROTTLE_MAX_MS)
}

private const val HTTP_TOO_MANY = 429
private const val HTTP_UNAVAILABLE = 503
private const val THROTTLE_MIN_MS = 2_000L
private const val THROTTLE_DEFAULT_MS = 30_000L
private const val THROTTLE_MAX_MS = 10 * 60_000L
internal const val RETRY_AFTER_ERROR_MS = 1_000L

/** The background of set images: white like their own background. */
internal val IMAGE_BACKGROUND = Color.White

/**
 * Opacity of the overlay in the dark theme: at a fifth, white takes the glare out. At a
 * third, the product images looked gray and matte.
 */
private const val VEIL_DARK = 0.2f

/** The same overlay as a filter on the pixels, for images without a background of their own. */
private val DAMPING_DARK = ColorFilter.tint(Color.Black.copy(alpha = VEIL_DARK), BlendMode.SrcAtop)

/** The placeholder image alone — also for areas that have no address at all. */
@Composable
public fun ImageFallback(modifier: Modifier = Modifier, size: Dp = 40.dp) {
    Box(
        modifier.background(MaterialTheme.colorScheme.surfaceContainer).testTag(IMAGE_FALLBACK),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            ImageVector.vectorResource(R.drawable.ic_stat_brick),
            null,
            Modifier.size(size),
            tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.45f),
        )
    }
}
