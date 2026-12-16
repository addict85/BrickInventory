package ch.brickinventoryapp.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.add
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarDefaults
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.NavigationRailDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.TopAppBarScrollBehavior
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.ui.theme.LocalAccentSurfaces
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.TabColors
import ch.brickinventoryapp.ui.theme.tabColors
import kotlin.math.roundToInt

// The frame of a tab destination: top bar, bottom bar and side bar. Here and not in the app, because a share's
// guest gets the owner's frame too, with only the shared destinations.

/** A destination of the bottom bar: route, icon and label. */
public data class Tab(val target: Any, val symbol: @Composable () -> Unit, val label: String)

/**
 * The title bar of a tab: plain text like every Material title (an icon in front read like a menu button), a
 * heading for screen readers, in the accent colours; it yields when scrolling down with [collapse].
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun TabTopBar(title: String, collapse: TopAppBarScrollBehavior?, navigationIcon: @Composable () -> Unit = {}) {
    val accent = LocalAccentSurfaces.current
    TopAppBar(
        title = { Text(title, fontWeight = FontWeight.SemiBold, modifier = Modifier.semantics { heading() }) },
        navigationIcon = navigationIcon,
        colors = TopAppBarDefaults.topAppBarColors(
            containerColor = accent.bar,
            titleContentColor = accent.onBar,
            navigationIconContentColor = accent.onBar,
            actionIconContentColor = accent.onBar,
            scrolledContainerColor = accent.bar,
        ),
        scrollBehavior = collapse,
    )
}

/**
 * The switcher below the app bar yields with it: at 200 % font switcher and search
 * would otherwise stay, and hardly anything of the first set would be visible.
 */
public fun Modifier.withBarCollapse(share: () -> Float): Modifier = clipToBounds().layout { measurable, limits ->
    val space = measurable.measure(limits)
    val height = (space.height * (1f - share())).roundToInt()
    layout(space.width, height) { space.place(0, height - space.height) }
}

/**
 * Sets | Parts | Minifigures — the same switcher as at the top of the web app. A change
 * of view, hence segments, also at 200 % font (then below each other).
 */
@Composable
public fun <T> CollectionSwitch(options: List<Pair<T, String>>, chosen: T, onChoice: (T) -> Unit, modifier: Modifier = Modifier) {
    ViewToggle(
        options = options,
        chosen = chosen,
        onChoice = onChoice,
        modifier = modifier.padding(horizontal = Spacing.medium, vertical = Spacing.tiny),
    )
}

/**
 * The bottom bar: Material's NavigationBar, every destination labelled in one size. Labels shrink at most to one and a
 * half times the normal size, otherwise the bar would override the system setting; if even that does not fit, only the
 * selected destination keeps its label and grows wider, the others carry their name for TalkBack and as a tooltip.
 */
@Composable
public fun TabBar(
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
public fun TabSidebar(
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
                        RailTarget(false, name, null, colors, { onChoice(screen) }, Modifier.fillMaxWidth()) { icon() }
                    }
                } else {
                    RailTarget(selected, name, compact?.size ?: size, colors, { onChoice(screen) }, Modifier.fillMaxWidth()) { icon() }
                }
            }
        }
    }
}

/** A destination of the side bar: icon with indicator, below it the label or (without [size]) only its name. */
@Composable
private fun RailTarget(
    chosen: Boolean,
    name: String,
    size: TextUnit?,
    colors: TabColors,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    symbol: @Composable () -> Unit,
) {
    Column(
        modifier.focusFrame(Shapes.tile).selectable(selected = chosen, onClick = onClick, role = Role.Tab)
            .then(if (size == null) Modifier.semantics { contentDescription = name } else Modifier)
            .padding(horizontal = Spacing.tiny, vertical = Spacing.medium),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.tiny),
    ) {
        Box(
            Modifier.size(width = DISPLAY_WIDTH, height = DISPLAY_HEIGHT)
                .background(if (chosen) colors.display else Color.Transparent, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            CompositionLocalProvider(LocalContentColor provides if (chosen) colors.onDisplay else colors.unselected) { symbol() }
        }
        if (size != null) {
            Text(
                name,
                style = MaterialTheme.typography.labelMedium.copy(fontSize = size),
                // Bold and in the primary color: the selected destination also differs in shape.
                fontWeight = if (chosen) FontWeight.Bold else FontWeight.Medium,
                color = if (chosen) colors.chosen else colors.unselected,
                maxLines = 1,
                overflow = TextOverflow.Clip,
            )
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
public data class TabSet(val all: Boolean, val factor: Float, val chosen: Int, val weight: Float)

/**
 * From the widths of the labels at full size ([widths], px, without [edge]) and the
 * font scale [font]: whether all fit, how far they shrink, otherwise how wide the selected destination becomes.
 */
public fun tabSet(widths: List<Float>, chosen: Int, total: Float, edge: Float, minTarget: Float, font: Float): TabSet {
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

/** Indicator size of a tab destination, as Material draws it. */
private val DISPLAY_WIDTH = 56.dp
private val DISPLAY_HEIGHT = 32.dp
