package ch.brickinventoryapp.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import androidx.navigation.NavDestination
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.*
import ch.brickinventoryapp.app.nav.Tab
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.TabTarget
import ch.brickinventoryapp.ui.components.ListHeader
import ch.brickinventoryapp.ui.components.ViewToggle
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.components.focusFrame
import ch.brickinventoryapp.ui.sentence
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.TabColors
import ch.brickinventoryapp.ui.theme.tabColors
import kotlin.math.roundToInt

/**
 * The bottom bar: Material's NavigationBar, every destination labelled in one size. Labels shrink at most to one and a
 * half times the normal size, otherwise the bar would override the system setting; if even that does not fit, only the
 * selected destination keeps its label and grows wider, the others carry their name for TalkBack and as a tooltip.
 */
@Composable
internal fun TabBar(
    targets: List<Tab>,
    chosen: (Any) -> Boolean,
    onChoice: (Any) -> Unit,
) {
    val colors = tabColors(MaterialTheme.colorScheme)
    val style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold)
    val meter = rememberTextMeasurer()
    val density = LocalDensity.current
    val direction = LocalLayoutDirection.current
    // A margin left and right: at 200 % “More” hit the screen edge.
    val insets = NavigationBarDefaults.windowInsets.add(WindowInsets(left = BAR_EDGE, right = BAR_EDGE))
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val sentence = with(density) {
            val inner = maxWidth.toPx() - insets.getLeft(this, direction) - insets.getRight(this, direction) -
                ITEM_GAP.toPx() * (targets.size - 1)
            tabSet(
                targets.map { meter.measure(it.label, style).size.width.toFloat() },
                targets.indexOfFirst { chosen(it.target) },
                inner,
                LABEL_SLACK.toPx(),
                DISPLAY_MIN.toPx(),
                fontScale
            )
        }
        NavigationBar(containerColor = colors.bar, windowInsets = insets) {
            targets.forEachIndexed { i, (screen, icon, name) ->
                val labeled = sentence.all || i == sentence.chosen
                // NavigationBarItem weighs itself 1f; the wider selected destination needs its own Row.
                Row(Modifier.weight(if (i == sentence.chosen) sentence.weight else 1f)) {
                    val item: @Composable RowScope.() -> Unit = {
                        TabItem(
                            chosen(screen),
                            name,
                            if (labeled) style.fontSize * sentence.factor else null,
                            colors,
                            { onChoice(screen) }
                        ) { icon() }
                    }
                    if (labeled) item() else WithTooltip(name, Modifier.fillMaxWidth()) { Row { item() } }
                }
            }
        }
    }
}

/**
 * One destination of the bottom bar. The indicator stays in the full main color: Material's
 * secondaryContainer barely stood out from the bar (tabColors).
 */
@Composable
private fun RowScope.TabItem(
    chosen: Boolean,
    name: String,
    size: TextUnit?,
    colors: TabColors,
    onClick: () -> Unit,
    symbol: @Composable () -> Unit,
) {
    NavigationBarItem(
        selected = chosen,
        onClick = onClick,
        icon = symbol,
        modifier = Modifier.focusFrame(Shapes.tile)
            .then(if (size == null) Modifier.semantics { contentDescription = name } else Modifier),
        label = size?.let { s ->
            {
                // Only as wide as the text: the slot is wider, and an unwrapped line laid out
                // at slot width counts as overflowing.
                Text(
                    name,
                    Modifier.width(IntrinsicSize.Max),
                    fontSize = s,
                    fontWeight = if (chosen) FontWeight.Bold else FontWeight.Medium,
                    maxLines = 1,
                    softWrap = false,
                    overflow = TextOverflow.Clip
                )
            }
        },
        colors = NavigationBarItemDefaults.colors(
            selectedIconColor = colors.onDisplay,
            selectedTextColor = colors.chosen,
            indicatorColor = colors.display,
            unselectedIconColor = colors.unselected,
            unselectedTextColor = colors.unselected,
        ),
    )
}

/** The side bar becomes as wide as the longest label needs at full size. */
@Composable
internal fun TabSidebar(
    targets: List<Tab>,
    chosen: (Any) -> Boolean,
    onChoice: (Any) -> Unit,
    /**
     * A phone at large font: only the selected destination keeps its label (as in the bottom bar), the
     * others carry their name for TalkBack and as a tooltip. All labelled at 200 %, the bar took a third
     * of the width and the content wrapped every second line.
     */
    iconsOnly: Boolean = false,
    /** With [iconsOnly]: the widest the bar may become; its label shrinks to fit, at most to [TAB_MIN_SCALE]. */
    widthCap: Dp = Dp.Infinity,
) {
    val colors = tabColors(MaterialTheme.colorScheme)
    val size = MaterialTheme.typography.labelMedium.fontSize
    val compact = if (iconsOnly) {
        compactRail(
            targets.firstOrNull { chosen(it.target) } ?: targets.maxBy { it.label.length },
            widthCap
        )
    } else {
        null
    }
    Surface(color = MaterialTheme.colorScheme.surface) {
        Column(
            Modifier.fillMaxHeight()
                .then(
                    if (compact != null) Modifier.width(compact.width) else Modifier.width(IntrinsicSize.Max).widthIn(min = SIDEBAR_WIDTH)
                )
                .windowInsetsPadding(NavigationRailDefaults.windowInsets).padding(vertical = Spacing.medium).selectableGroup(),
            horizontalAlignment = Alignment.CenterHorizontally,
            // Centred in the height: at the top, five targets left a tablet's bar empty below the middle.
            verticalArrangement = Arrangement.Center,
        ) {
            targets.forEach { (screen, icon, name) ->
                val selected = chosen(screen)
                if (compact != null && !selected) {
                    WithTooltip(name, Modifier.fillMaxWidth()) {
                        TabTarget(false, name, null, colors, { onChoice(screen) }, Modifier.fillMaxWidth()) { icon() }
                    }
                } else {
                    TabTarget(selected, name, compact?.size ?: size, colors, { onChoice(screen) }, Modifier.fillMaxWidth()) { icon() }
                }
            }
        }
    }
}

/** Width and label size of the compact side bar. */
private class CompactRail(val width: Dp, val size: TextUnit)

/**
 * As wide as the selected label needs, not the widest: measured over all five, „Sammlung“ made the bar a
 * quarter of the phone on every tab. A tab change replaces the content anyway, so its width may follow.
 */
@Composable
private fun compactRail(selected: Tab, cap: Dp): CompactRail {
    val style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold)
    val meter = rememberTextMeasurer()
    val label = meter.measure(selected.label, style, softWrap = false, maxLines = 1).size.width.toFloat()
    return with(LocalDensity.current) {
        val inner = Spacing.tiny * 2 + LABEL_SLACK
        val floor = minOf(fontScale, TAB_MIN_SCALE) / fontScale
        val factor = if (label <= 0f) 1f else ((cap - inner).toPx() / label).coerceIn(floor, 1f)
        CompactRail(maxOf(SIDEBAR_WIDTH, (label * factor).toDp() + inner), style.fontSize * factor)
    }
}

/** How the bottom bar is labelled: all with [factor] of the full size, or only [chosen] with [weight]. */
internal data class TabSet(val all: Boolean, val factor: Float, val chosen: Int, val weight: Float)

/**
 * From the widths of the labels at full size ([widths], px, without [edge]) and the
 * font scale [font]: whether all fit, how far they shrink, otherwise how wide the selected destination becomes.
 */
internal fun tabSet(widths: List<Float>, chosen: Int, total: Float, edge: Float, minTarget: Float, font: Float): TabSet {
    val share = total / widths.size - edge
    val floor = minOf(font, TAB_MIN_SCALE) / font
    val factor = minOf(1f, share / (widths.maxOrNull() ?: 1f))
    if (factor >= floor || chosen < 0 || widths.size < 2) return TabSet(true, maxOf(factor, floor), chosen, 1f)
    val needed = widths[chosen] + edge
    val rest = (total - needed) / (widths.size - 1)
    if (rest >= minTarget) return TabSet(false, 1f, chosen, needed / rest)
    val free = total - minTarget * (widths.size - 1)
    return TabSet(false, ((free - edge) / widths[chosen]).coerceIn(floor, 1f), chosen, free / minTarget)
}

/** No label becomes smaller than one and a half times the normal size (WCAG 1.4.4). */
private const val TAB_MIN_SCALE = 1.5f

/** Width of an unlabelled destination: indicator and margin. */
private val DISPLAY_MIN = 64.dp

/** Material's gap between two NavigationBarItems; the labels have to fit without it. */
private val ITEM_GAP = 8.dp

/**
 * The label may use its whole item; 2 dp absorb rounding. More, and „Sammlung“ no longer
 * fitted a fifth of a phone at normal size: only the selected destination was labelled.
 */
private val LABEL_SLACK = 2.dp

/** Distance of the outermost destinations to the screen edge. */
private val BAR_EDGE = 8.dp
private val SIDEBAR_WIDTH = 80.dp

/**
 * Sets | Parts | Minifigures — the same switcher as at the top of the web app. A change
 * of view, hence segments, also at 200 % font (then below each other).
 */
@Composable
internal fun CollectionToggle(current: Any, onChoice: (Any) -> Unit, modifier: Modifier = Modifier) {
    val texts = listOf(R.string.nav_sets, R.string.nav_parts, R.string.nav_minifigs)
    val targets = COLLECTION_TARGETS.zip(texts).map { (target, text) -> target to stringResource(text) }
    ViewToggle<Any?>(
        options = targets,
        chosen = current,
        onChoice = { if (it != null) onChoice(it) },
        modifier = modifier.padding(
            horizontal = Spacing.medium,
            vertical = Spacing.tiny
        ),
    )
}

/**
 * The switcher above the content, unless a ListAndDetail took it into its list column. On a phone at large font
 * the side bar is forced: there it yields with the app bar, or it and the search left room for hardly one set.
 */
@Composable
internal fun SwitcherAbove(switcher: ListHeader?, narrow: Boolean, collapsed: () -> Float) {
    if (switcher == null || switcher.placed) return
    Box(if (narrow) Modifier.withBarCollapse(collapsed) else Modifier) { switcher.content() }
}

/**
 * The switcher below the app bar yields with it: at 200 % font switcher and search
 * would otherwise stay, and hardly anything of the first set would be visible.
 */
internal fun Modifier.withBarCollapse(share: () -> Float): Modifier = clipToBounds().layout { measurable, limits ->
    val space = measurable.measure(limits)
    val height = (space.height * (1f - share())).roundToInt()
    layout(space.width, height) { space.place(0, height - space.height) }
}

/** Which part of the collection is open; next to a set detail “Sets” stays selected. */
internal fun collectionTarget(target: NavDestination): Any =
    COLLECTION_TARGETS.firstOrNull { target.hasRoute(it::class) } ?: CollectionTarget.Gallery

/** Like a tab: save the state of the others, do not stack twice. */
internal fun androidx.navigation.NavController.toTab(target: Any) =
    navigate(target) {
        popUpTo(graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
