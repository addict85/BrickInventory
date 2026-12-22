package ch.brickinventoryapp.ui.components

import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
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

/**
 * In tabletop posture [top] takes the part of this box above the fold and [bottom] the rest; on any other window
 * [flat] takes the whole box. One looks at the upper half while the lower half lies on the table: what is read
 * goes up, what is touched goes down, and nothing sits on the hinge.
 */
@Composable
public fun TabletopSplit(
    modifier: Modifier = Modifier,
    fold: Float? = rememberTabletopFold(),
    top: @Composable ColumnScope.() -> Unit,
    bottom: @Composable ColumnScope.() -> Unit,
    flat: @Composable () -> Unit,
) {
    if (fold == null) {
        Box(modifier) { flat() }
        return
    }
    var origin by remember { mutableFloatStateOf(0f) }
    val upper = with(LocalDensity.current) { (fold - origin).coerceAtLeast(0f).toDp() }
    Column(modifier.onGloballyPositioned { origin = it.positionInWindow().y }.testTag(TABLETOP_TAG)) {
        Column(Modifier.fillMaxWidth().height(upper), content = top)
        Column(Modifier.fillMaxWidth().weight(1f), content = bottom)
    }
}

/** The tabletop layout's tag, so a test can tell it from the flat one. */
public const val TABLETOP_TAG: String = "tabletop-split"
