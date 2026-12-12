package ch.brickinventoryapp.ui.util

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import ch.brickinventoryapp.model.util.resolveFullUrl
import ch.brickinventoryapp.model.util.resolveFullUrlViaProxy
import ch.brickinventoryapp.model.util.resolveThumbUrl

/**
 * Preview image that falls back to the full resolution: after a CSV import the server answers 404 for
 * `_thumb` until it has generated it. It switches on the first error instead of asking for the missing file
 * again; [fullViaProxy] for parts and figures.
 */
@Composable
public fun rememberTileImageWithFallback(
    serverUrl: String,
    imageLocal: String?,
    imageUrl: String?,
    fullViaProxy: Boolean = false
): Pair<String?, () -> Unit> {
    var useFallback by remember(serverUrl, imageLocal, imageUrl) { mutableStateOf(false) }
    val url = if (useFallback) {
        if (fullViaProxy) {
            resolveFullUrlViaProxy(serverUrl, imageLocal, imageUrl)
        } else {
            resolveFullUrl(serverUrl, imageLocal, imageUrl)
        }
    } else {
        resolveThumbUrl(serverUrl, imageLocal, imageUrl)
    }
    return url to { useFallback = true }
}
