package ch.brickinventoryapp.ui.components

import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker

/**
 * In tabletop posture (half opened, fold across the window) the top of the fold in window pixels; null on any
 * other window. The lower half then lies nearly flat and one looks at the upper half, so a list that sizes its
 * entries for the window height should size them for the part above the fold.
 */
@Composable
public fun rememberTabletopFold(): Float? {
    val activity = LocalActivity.current ?: return null
    val layout by remember(activity) { WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity) }
        .collectAsStateWithLifecycle(initialValue = null)
    val fold = layout?.displayFeatures?.filterIsInstance<FoldingFeature>()?.firstOrNull {
        it.orientation == FoldingFeature.Orientation.HORIZONTAL && it.state == FoldingFeature.State.HALF_OPENED
    } ?: return null
    return fold.bounds.top.toFloat()
}
