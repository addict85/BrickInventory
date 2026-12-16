package ch.brickinventoryapp.ui.components

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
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
 * List on the left, detail on the right — on wide windows ([ch.brickinventoryapp.ui.listAndDetail]). The list keeps a
 * good two-fifths, so its grid has two columns; the detail gets the rest and thus stays readable in one column. Whether
 * side by side is decided by the caller based on the window, because the scaffold (side rail) depends on it too.
 */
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
    BackHandler(enabled = onCloseDetail != null) { onCloseDetail?.invoke() }
    val hinge = rememberHinge()
    var row by remember { mutableStateOf<Rect?>(null) }
    val split = row?.let { r -> hinge?.let { hingeSplit(it.left, it.right, r.left, r.right) } }
    val density = LocalDensity.current
    val header = LocalListHeader.current
    if (header != null) {
        DisposableEffect(header) {
            header.placed = true
            onDispose { header.placed = false }
        }
    }
    val withHeader: @Composable () -> Unit = {
        Column(Modifier.fillMaxSize()) {
            header?.content?.invoke()
            Box(Modifier.weight(1f)) { list() }
        }
    }
    Row(modifier.fillMaxSize().onGloballyPositioned { row = it.boundsInWindow() }) {
        CompositionLocalProvider(LocalListHeader provides null) {
            if (split != null) {
                // On a foldable the panes meet at the hinge: no text runs across the fold.
                Box(Modifier.width(with(density) { split.first.toDp() }).fillMaxHeight()) { withHeader() }
                Spacer(Modifier.width(with(density) { split.second.toDp() }))
            } else {
                Box(Modifier.weight(0.42f).fillMaxHeight()) { withHeader() }
                VerticalDivider()
            }
            Box(Modifier.weight(0.58f).fillMaxHeight()) {
                CompositionLocalProvider(LocalInDetailArea provides true) { detail() }
            }
        }
    }
}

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
