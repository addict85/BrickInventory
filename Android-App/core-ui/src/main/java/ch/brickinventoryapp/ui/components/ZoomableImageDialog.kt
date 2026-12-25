package ch.brickinventoryapp.ui.components

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ZoomIn
import androidx.compose.material.icons.filled.ZoomOut
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.fmtShare
import coil3.ImageLoader

/**
 * Full-screen image with zoom and pan, one component for set detail and catalog. Zoom also works without two
 * fingers (WCAG 2.5.1): double-tap and the bar with minus, factor and plus, as in the PDF viewer.
 */
@Composable
public fun ZoomableImageDialog(
    imageUrl: String,
    contentDescription: String?,
    imageLoader: ImageLoader,
    onDismiss: () -> Unit
) {
    ZoomFrame(onDismiss) { modifier ->
        ProductImage(
            model = imageUrl,
            imageLoader = imageLoader,
            contentDescription = contentDescription,
            fallbackSize = 96.dp,
            // The dialog follows the theme; only the image sits on (dimmed in the dark theme) white.
            imageBackground = true,
            modifier = modifier,
            contentScale = ContentScale.Fit
        )
    }
}

/**
 * The same zoom for an image already in memory: a share's guest loads images with its own session, which the
 * app's image loader does not know.
 */
@Composable
public fun ZoomableImageDialog(image: ImageBitmap, contentDescription: String?, onDismiss: () -> Unit) {
    ZoomFrame(onDismiss) { modifier ->
        Image(
            image,
            contentDescription,
            // The same backgrounds as ProductImage's imageBackground, so both zooms look alike.
            modifier.background(
                if (MaterialTheme.colorScheme.surface.luminance() < DARK_SURFACE) {
                    MaterialTheme.colorScheme.surfaceContainerHighest
                } else {
                    IMAGE_BACKGROUND
                },
            ),
            contentScale = ContentScale.Fit,
        )
    }
}

@Composable
private fun ZoomFrame(onDismiss: () -> Unit, image: @Composable (Modifier) -> Unit) {
    var zoomScale by remember { mutableFloatStateOf(1f) }
    var zoomOffset by remember { mutableStateOf(Offset.Zero) }
    fun setZoom(factor: Float) {
        zoomScale = factor.coerceIn(ZOOM_MIN, ZOOM_MAX)
        if (zoomScale <= ZOOM_MIN) zoomOffset = Offset.Zero
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Box(
            Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.surface)
                .testTag(ZOOM_DIALOG_TAG)
                .pointerInput(Unit) {
                    detectTransformGestures { _, pan, zoom, _ ->
                        val newScale = (zoomScale * zoom).coerceIn(ZOOM_MIN, ZOOM_MAX)
                        zoomOffset = if (newScale <= ZOOM_MIN) Offset.Zero else zoomOffset + pan
                        zoomScale = newScale
                    }
                }
                .pointerInput(Unit) {
                    detectTapGestures(onDoubleTap = { setZoom(if (zoomScale > ZOOM_MIN + 0.01f) ZOOM_MIN else ZOOM_DOUBLE_TAP) })
                }
        ) {
            image(
                Modifier
                    .fillMaxWidth()
                    .aspectRatio(1f)
                    .align(Alignment.Center)
                    .padding(Spacing.veryLarge)
                    .graphicsLayer(
                        scaleX = zoomScale,
                        scaleY = zoomScale,
                        translationX = zoomOffset.x,
                        translationY = zoomOffset.y
                    )
            )
            CloseButton(onDismiss)
            ImageZoomBar(zoomScale, ::setZoom, Modifier.align(Alignment.BottomCenter).padding(bottom = Spacing.veryLarge))
        }
    }
}

private const val DARK_SURFACE = 0.5f

/** The test tag of the zoom's surface, for tests of every screen that opens it. */
public const val ZOOM_DIALOG_TAG: String = "image-zoom"

/** Minus, factor and plus; the factor doubles as „back to 100%“. */
@Composable
private fun ImageZoomBar(zoom: Float, setZoom: (Float) -> Unit, modifier: Modifier) {
    Row(
        modifier.background(
            MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f),
            shape = Shapes.chip
        ).padding(horizontal = Spacing.tiny),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        WithTooltip(stringResource(R.string.pdfview_zoom_out)) {
            val enabled = zoom > ZOOM_MIN + 0.01f
            IconButton(onClick = { setZoom(zoom / ZOOM_STEP) }, enabled = enabled) {
                Icon(
                    Icons.Default.ZoomOut,
                    stringResource(R.string.pdfview_zoom_out),
                    tint = MaterialTheme.colorScheme.onSurface.copy(alpha = if (enabled) 1f else 0.38f)
                )
            }
        }
        Box(
            Modifier.clickable(onClickLabel = stringResource(R.string.pdfview_zoom_reset), role = Role.Button) { setZoom(ZOOM_MIN) }
                .defaultMinSize(minWidth = 56.dp, minHeight = 48.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(fmtShare(zoom.toDouble()), color = MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.labelMedium)
        }
        WithTooltip(stringResource(R.string.pdfview_zoom_in)) {
            val enabled = zoom < ZOOM_MAX - 0.01f
            IconButton(onClick = { setZoom(zoom * ZOOM_STEP) }, enabled = enabled) {
                Icon(
                    Icons.Default.ZoomIn,
                    stringResource(R.string.pdfview_zoom_in),
                    tint = MaterialTheme.colorScheme.onSurface.copy(alpha = if (enabled) 1f else 0.38f)
                )
            }
        }
    }
}

private const val ZOOM_MIN = 1f
private const val ZOOM_MAX = 6f
private const val ZOOM_STEP = 1.5f
private const val ZOOM_DOUBLE_TAP = 2f

/** Top right on its own circle: the image fills the screen, the button must stand out from it. */
@Composable
private fun BoxScope.CloseButton(onDismiss: () -> Unit) {
    WithTooltip(stringResource(R.string.detail_close), Modifier.align(Alignment.TopEnd)) {
        IconButton(
            onClick = onDismiss,
            modifier = Modifier
                .padding(20.dp)
                .background(MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f), shape = CircleShape)
        ) {
            Icon(Icons.Default.Close, stringResource(R.string.detail_close), tint = MaterialTheme.colorScheme.onSurface)
        }
    }
}
