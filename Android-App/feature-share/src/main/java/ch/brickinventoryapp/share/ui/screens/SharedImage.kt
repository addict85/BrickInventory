package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.ui.theme.Shapes

/**
 * An image of the share's server, fetched with the guest session (the account's image loader knows neither the
 * server nor the session). Held only in memory; a grey square while it loads or where there is none.
 */
@Composable
internal fun SharedImage(address: String?, image: suspend (String) -> ImageBitmap?, modifier: Modifier = Modifier) {
    val bitmap by produceState<ImageBitmap?>(null, address) { value = address?.let { image(it) } }
    val frame = modifier.size(IMAGE_SIZE).clip(Shapes.card).background(MaterialTheme.colorScheme.surfaceVariant)
    Box(frame) {
        bitmap?.let { Image(it, contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.size(IMAGE_SIZE)) }
    }
}

private val IMAGE_SIZE = 56.dp
