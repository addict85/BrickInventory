package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.ImageFallback
import ch.brickinventoryapp.ui.components.ZoomableImageDialog
import ch.brickinventoryapp.ui.theme.Shapes

/**
 * An image of the share's server, fetched with the guest session (the account's image loader knows neither the
 * server nor the session). Held only in memory; the app's brick placeholder while it loads or where there is none,
 * as in the main lists. With [zoomName] a loaded image opens the app's zoom, as in the owner's set detail.
 */
@Composable
internal fun SharedImage(
    address: String?,
    image: suspend (String) -> ImageBitmap?,
    modifier: Modifier = Modifier,
    zoomName: String? = null,
) {
    val bitmap by produceState<ImageBitmap?>(null, address) { value = address?.let { image(it) } }
    var zooming by remember { mutableStateOf(false) }
    val shown = bitmap
    val zoom = if (zoomName != null && shown != null) {
        Modifier.clickable(onClickLabel = stringResource(R.string.cd_image_enlarge), role = Role.Button) { zooming = true }
    } else {
        Modifier
    }
    Box(modifier.size(IMAGE_SIZE).clip(Shapes.card).then(zoom)) {
        if (shown == null) {
            ImageFallback(Modifier.matchParentSize(), FALLBACK_SIZE)
        } else {
            Image(shown, contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.size(IMAGE_SIZE))
        }
    }
    if (zooming && shown != null) ZoomableImageDialog(shown, zoomName, onDismiss = { zooming = false })
}

private val FALLBACK_SIZE = 24.dp

private val IMAGE_SIZE = 56.dp
