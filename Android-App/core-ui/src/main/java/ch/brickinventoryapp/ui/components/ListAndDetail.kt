package ch.brickinventoryapp.ui.components

import androidx.activity.compose.LocalActivity
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarColors
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.VerticalDivider
import androidx.compose.material3.adaptive.ExperimentalMaterial3AdaptiveApi
import androidx.compose.material3.adaptive.layout.AnimatedPane
import androidx.compose.material3.adaptive.layout.ListDetailPaneScaffold
import androidx.compose.material3.adaptive.layout.PaneAdaptedValue
import androidx.compose.material3.adaptive.layout.PaneExpansionAnchor
import androidx.compose.material3.adaptive.layout.PaneScaffoldDirective
import androidx.compose.material3.adaptive.layout.ThreePaneScaffoldValue
import androidx.compose.material3.adaptive.layout.rememberPaneExpansionState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.Spacing
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlin.coroutines.cancellation.CancellationException

/**
 * The key of the entry whose detail currently sits next to it — the list marks
 * its tile. As a Local instead of a parameter, because the list only needs it in the two-pane view.
 */
public val LocalOpenDetail: ProvidableCompositionLocal<String?> = staticCompositionLocalOf<String?> { null }

/**
 * What the scaffold puts above its content (the collection switcher). A [ListAndDetail] takes it into its list
 * column, so it does not span the detail as if it steered that too; [placed] tells the scaffold to leave it out.
 */
@Stable
public class ListHeader {
    public var placed: Boolean by mutableStateOf(false)
        internal set

    /** Set by the scaffold on every composition, like rememberUpdatedState. */
    public var content: @Composable () -> Unit by mutableStateOf({})
}

/** The header of the surrounding scaffold; null where there is none. */
public val LocalListHeader: ProvidableCompositionLocal<ListHeader?> = staticCompositionLocalOf<ListHeader?> { null }

/**
 * List on the left, detail on the right — on wide windows ([ch.brickinventoryapp.ui.listAndDetail]), laid out by
 * Material's ListDetailPaneScaffold. The list keeps a good two-fifths, so its grid has two columns; the detail gets
 * the rest and thus stays readable in one column. On a foldable the panes meet at the hinge instead. Whether side by
 * side is decided by the caller based on the window, because the scaffold (side rail) depends on it too.
 */
@OptIn(ExperimentalMaterial3AdaptiveApi::class)
@Composable
public fun ListAndDetail(
    modifier: Modifier = Modifier,
    /**
     * Closes the detail pane. Given, back closes it before it leaves the list: on a phone the detail is a page
     * of its own that back closes too, and on a tablet back would otherwise jump past the list it stands next to.
     */
    onCloseDetail: (() -> Unit)? = null,
    list: @Composable () -> Unit,
    detail: @Composable () -> Unit,
) {
    val backProgress = remember { Animatable(0f) }
    // The swipe previews the closing: the detail shrinks and fades with the finger, a cancelled swipe springs back.
    PredictiveBackHandler(enabled = onCloseDetail != null) { events ->
        try {
            events.collect { backProgress.snapTo(it.progress) }
            onCloseDetail?.invoke()
        } catch (e: CancellationException) {
            // The handler's job is cancelled with the swipe; the spring back must still run.
            withContext(NonCancellable) { backProgress.animateTo(0f) }
            throw e
        }
        backProgress.snapTo(0f)
    }
    val hinge = rememberHinge()
    // Only a hinge needs the row's place in the window; without one nothing is written on every layout.
    var row by remember { mutableStateOf<Rect?>(null) }
    val split = row?.let { r -> hinge?.let { hingeSplit(it.left, it.right, r.left, r.right) } }
    val header = LocalListHeader.current
    if (header != null) {
        DisposableEffect(header) {
            header.placed = true
            onDispose { header.placed = false }
        }
    }
    val expansion = rememberPaneExpansionState(anchors = LIST_SHARE, initialAnchoredIndex = 0)
    ListDetailPaneScaffold(
        directive = remember(split, hinge) { twoPanes(if (split != null && hinge != null) listOf(hinge) else emptyList()) },
        value = BOTH_PANES,
        // A hinge leaves the split to the scaffold's excluded bounds; otherwise the list keeps its share.
        paneExpansionState = if (split != null) null else expansion,
        modifier = modifier.fillMaxSize().then(
            if (hinge != null) Modifier.onGloballyPositioned { row = it.boundsInWindow() } else Modifier
        ),
        listPane = {
            AnimatedPane {
                CompositionLocalProvider(LocalListHeader provides null) {
                    Row(Modifier.fillMaxSize()) {
                        Column(Modifier.weight(1f).fillMaxHeight()) {
                            header?.content?.invoke()
                            Box(Modifier.weight(1f)) { list() }
                        }
                        if (split == null) VerticalDivider()
                    }
                }
            }
        },
        detailPane = {
            AnimatedPane {
                Box(
                    Modifier.fillMaxSize().graphicsLayer {
                        val p = backProgress.value
                        scaleX = 1f - BACK_SHRINK * p
                        scaleY = 1f - BACK_SHRINK * p
                        alpha = 1f - BACK_FADE * p
                    }
                ) {
                    CompositionLocalProvider(LocalListHeader provides null, LocalInDetailArea provides true) { detail() }
                }
            }
        },
    )
}

/** Two panes side by side, no gap of Material's own (the divider marks the edge); [hinge] as excluded bounds. */
@OptIn(ExperimentalMaterial3AdaptiveApi::class)
private fun twoPanes(hinge: List<Rect>) = PaneScaffoldDirective(
    maxHorizontalPartitions = 2,
    horizontalPartitionSpacerSize = 0.dp,
    maxVerticalPartitions = 1,
    verticalPartitionSpacerSize = 0.dp,
    defaultPanePreferredWidth = 360.dp,
    excludedBounds = hinge,
)

@OptIn(ExperimentalMaterial3AdaptiveApi::class)
private val BOTH_PANES = ThreePaneScaffoldValue(
    primary = PaneAdaptedValue.Expanded,
    secondary = PaneAdaptedValue.Expanded,
    tertiary = PaneAdaptedValue.Hidden,
)

/** The list's share of the width: two grid columns in it, one readable column for the detail. */
@OptIn(ExperimentalMaterial3AdaptiveApi::class)
private val LIST_SHARE = listOf(PaneExpansionAnchor.Proportion(0.42f))

/** How far the detail shrinks and fades at the end of a back swipe, before it closes. */
private const val BACK_SHRINK = 0.1f
private const val BACK_FADE = 0.3f

/** A vertical fold that separates the window (or hides content), in window pixels; null on any other window. */
@Composable
private fun rememberHinge(): Rect? {
    val activity = LocalActivity.current ?: return null
    val layout by remember(activity) { WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity) }
        .collectAsStateWithLifecycle(initialValue = null)
    val fold = layout?.displayFeatures?.filterIsInstance<FoldingFeature>()?.firstOrNull {
        it.orientation == FoldingFeature.Orientation.VERTICAL &&
            (it.isSeparating || it.occlusionType == FoldingFeature.OcclusionType.FULL)
    } ?: return null
    return Rect(fold.bounds.left.toFloat(), fold.bounds.top.toFloat(), fold.bounds.right.toFloat(), fold.bounds.bottom.toFloat())
}

/**
 * List width and gap in pixels when a hinge from [hingeLeft] to [hingeRight] crosses the row from [rowLeft] to
 * [rowRight]; null when it lies outside or would leave a pane narrower than a quarter of the row.
 */
internal fun hingeSplit(hingeLeft: Float, hingeRight: Float, rowLeft: Float, rowRight: Float): Pair<Float, Float>? {
    val width = rowRight - rowLeft
    val list = hingeLeft - rowLeft
    val detail = rowRight - hingeRight
    if (width <= 0f || list < width * MIN_PANE || detail < width * MIN_PANE) return null
    return list to (hingeRight - hingeLeft)
}

private const val MIN_PANE = 0.25f

/**
 * Does the screen sit as the right half next to its list? Then its
 * button at the top only closes the detail, and a back arrow would promise a page that doesn't
 * exist — Material only shows it in list and detail when single-column.
 */
internal val LocalInDetailArea = staticCompositionLocalOf { false }

/**
 * The key under which a list recognizes its open detail ([LocalOpenDetail]).
 * Parts carry the color along, because the same number in several colors has its own tile.
 */
public fun detailKey(kind: String, number: String, color: Int? = null): String = "$kind|$number|${color ?: ""}"

/**
 * The button at the top left of a detail page: back on its own page, close next to the
 * list or in the sheet ([close]). Always on the left, so nobody has to hunt for it in any scope.
 */
@Composable
public fun BackButton(onClick: () -> Unit, close: Boolean = LocalInDetailArea.current) {
    val text = stringResource(if (close) R.string.detail_close else R.string.common_back)
    WithTooltip(text) {
        IconButton(onClick = onClick) {
            Icon(if (close) Icons.Default.Close else Icons.AutoMirrored.Filled.ArrowBack, contentDescription = text)
        }
    }
}

/**
 * The header of every detail view: back resp. close on the left, the name as the heading,
 * actions on the right. A long name wraps to a second line, and the bar grows with it —
 * with a single line, at 200% only the beginning would be there.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun DetailTopAppBar(
    title: String,
    onBack: () -> Unit,
    subtitle: String? = null,
    close: Boolean = LocalInDetailArea.current,
    colors: TopAppBarColors = TopAppBarDefaults.topAppBarColors(),
    actions: @Composable RowScope.() -> Unit = {},
) {
    var rows by remember { mutableIntStateOf(1) }
    val density = LocalDensity.current
    val typo = MaterialTheme.typography
    val height = with(density) {
        typo.titleLarge.lineHeight.toDp() * rows + (if (subtitle != null) typo.bodySmall.lineHeight.toDp() else 0.dp)
    } + Spacing.large * 2
    TopAppBar(
        title = {
            Column {
                // With large text, three lines: a part name with 30 characters needed them at 200%.
                Text(
                    title,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = if (largeFont()) 3 else 2,
                    overflow = TextOverflow.Ellipsis,
                    onTextLayout = { rows = it.lineCount },
                    modifier = Modifier.semantics { heading() }
                )
                if (subtitle != null) {
                    Text(
                        subtitle,
                        style = typo.bodySmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        },
        expandedHeight = maxOf(TopAppBarDefaults.TopAppBarExpandedHeight, height),
        navigationIcon = { BackButton(onBack, close) },
        actions = actions,
        colors = colors,
    )
}
