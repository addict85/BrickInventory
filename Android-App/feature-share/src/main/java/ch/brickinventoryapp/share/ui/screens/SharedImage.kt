package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.ui.components.ImageFallback
import ch.brickinventoryapp.ui.theme.Shapes

/**
 * An image of the share's server, fetched with the guest session (the account's image loader knows neither the
 * server nor the session). Held only in memory; the app's brick placeholder while it loads or where there is none,
 * as in the main lists.
 */
@Composable
internal fun SharedImage(address: String?, image: suspend (String) -> ImageBitmap?, modifier: Modifier = Modifier) {
    val bitmap by produceState<ImageBitmap?>(null, address) { value = address?.let { image(it) } }
    Box(modifier.size(IMAGE_SIZE).clip(Shapes.card)) {
        val shown = bitmap
        if (shown == null) {
            ImageFallback(Modifier.matchParentSize(), FALLBACK_SIZE)
        } else {
            Image(shown, contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.size(IMAGE_SIZE))
        }
    }
}

private val FALLBACK_SIZE = 24.dp

private val IMAGE_SIZE = 56.dp
