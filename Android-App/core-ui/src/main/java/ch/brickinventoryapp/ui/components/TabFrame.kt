package ch.brickinventoryapp.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.add
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.material3.adaptive.navigationsuite.NavigationSuiteScaffoldLayout
import androidx.compose.material3.adaptive.navigationsuite.NavigationSuiteType
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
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
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.ui.NavigationMode
import ch.brickinventoryapp.ui.theme.LocalAccentSurfaces
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.TabColors
import ch.brickinventoryapp.ui.theme.tabColors
import kotlin.math.roundToInt

// The frame of a tab destination: top bar, bottom bar and side bar. Here and not in the app, because a share's
// guest gets the owner's frame too, with only the shared destinations.

/** A destination of the bottom bar: route, icon and label. Immutable: [target] is a route object, never changed. */
@Immutable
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
 * The frame around a tab destination: Material's adaptive NavigationSuiteScaffoldLayout places the bar below or the
 * rail beside [content] and takes their insets from it. The bar and rail are ours ([TabBar], [TabSidebar]):
 * Material's items neither cap labels at 200 % nor drop them for a tooltip in a low landscape window. Without
 * [targets] (a share without tabs yet) the content takes the whole window.
 */
@Composable
public fun TabFrame(
    mode: NavigationMode,
    targets: List<Tab>?,
    chosen: (Any) -> Boolean,
    onChoice: (Any) -> Unit,
    content: @Composable () -> Unit,
) {
    val type = when {
        targets == null -> NavigationSuiteType.None
        mode == NavigationMode.SIDEBAR -> NavigationSuiteType.NavigationRail
        else -> NavigationSuiteType.NavigationBar
    }
    NavigationSuiteScaffoldLayout(
        navigationSuite = {
            if (targets != null) {
                if (type == NavigationSuiteType.NavigationRail) TabSidebar(targets, chosen, onChoice) else TabBar(targets, chosen, onChoice)
            }
        },
        navigationSuiteType = type,
    ) {
        val taken = when (type) {
            NavigationSuiteType.NavigationBar -> NavigationBarDefaults.windowInsets.only(WindowInsetsSides.Bottom)
            NavigationSuiteType.NavigationRail -> NavigationRailDefaults.windowInsets.only(WindowInsetsSides.Start)
            else -> WindowInsets(0, 0, 0, 0)
        }
        Box(Modifier.consumeWindowInsets(taken)) { content() }
    }
}

/**
 * The bottom bar: Material's NavigationBar, every destination labelled in one size, also at large font. The labels
 * grow at most to [NAV_LABEL_MAX_SCALE] and shrink to fit down to the normal size; what still does not fit ends in an
 * ellipsis. A side rail on the phone took a quarter of the width, and dropping labels made bookmark and book alike.
 */
@Composable
public fun TabBar(
    targets: List<Tab>,
    chosen: (Any) -> Boolean,
    onChoice: (Any) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val colors = remember(scheme) { tabColors(scheme) }
    val style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold)
    val meter = rememberTextMeasurer()
    val density = LocalDensity.current
    val direction = LocalLayoutDirection.current
    // A margin left and right: at 200 % “More” hit the screen edge.
    val insets = NavigationBarDefaults.windowInsets.add(WindowInsets(left = BAR_EDGE, right = BAR_EDGE))
    // Measured once per label set and font, not on every recomposition of the bar.
    val widths = remember(targets.map { it.label }, style, density) {
        targets.map { meter.measure(it.label, style, softWrap = false, maxLines = 1).size.width.toFloat() }
    }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val scale = with(density) {
            val inner = maxWidth.toPx() - insets.getLeft(this, direction) - insets.getRight(this, direction) -
                ITEM_GAP.toPx() * (targets.size - 1)
            navLabelScale(widths, inner, LABEL_SLACK.toPx(), fontScale)
        }
        NavigationBar(containerColor = colors.bar, windowInsets = insets) {
            targets.forEach { (screen, icon, name) ->
                TabItem(chosen(screen), name, style.scaled(scale), colors, { onChoice(screen) }) { icon() }
            }
        }
    }
}

/** The letter spacing shrinks with the size: left at full size, „Sammlung“ was cut although it was measured to fit. */
private fun TextStyle.scaled(factor: Float) = copy(fontSize = fontSize * factor, letterSpacing = letterSpacing * factor)

/**
 * One destination of the bottom bar. The indicator stays in the full main color: Material's
 * secondaryContainer barely stood out from the bar (tabColors).
 */
@Composable
private fun RowScope.TabItem(
    chosen: Boolean,
    name: String,
    style: TextStyle,
    colors: TabColors,
    onClick: () -> Unit,
    symbol: @Composable () -> Unit,
) {
    NavigationBarItem(
        selected = chosen,
        onClick = onClick,
        icon = symbol,
        modifier = Modifier.focusFrame(Shapes.tile),
        label = {
            // The semantics keep the whole name, so TalkBack reads it even where the ellipsis cuts it.
            Text(
                name,
                fontWeight = if (chosen) FontWeight.Bold else FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                style = style
            )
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

/**
 * The side bar of wide windows. Every destination keeps its label at full size while the height allows; a low
 * window (landscape at 200 %) first caps the labels like the bottom bar, then keeps only the selected one. It
 * scrolls as a last resort, so “More” never ends up below the screen edge.
 */
@Composable
public fun TabSidebar(
    targets: List<Tab>,
    chosen: (Any) -> Boolean,
    onChoice: (Any) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val colors = remember(scheme) { tabColors(scheme) }
    val base = MaterialTheme.typography.labelMedium
    val meter = rememberTextMeasurer()
    val density = LocalDensity.current
    val capped = minOf(density.fontScale, NAV_LABEL_MAX_SCALE) / density.fontScale
    // One label line at full and at capped size; measured once per font, not on every layout of the rail.
    val lines = remember(base, density) {
        listOf(1f, capped).map { factor ->
            meter.measure("Ag", base.copy(fontSize = base.fontSize * factor)).size.height + with(density) { Spacing.tiny.toPx() }
        }
    }
    BoxWithConstraints(Modifier.fillMaxHeight()) {
        val rail = with(density) {
            val insets = NavigationRailDefaults.windowInsets
            val available = maxHeight.toPx() - insets.getTop(this) - insets.getBottom(this) - (Spacing.medium * 2).toPx()
            val target = (Spacing.medium * 2 + DISPLAY_HEIGHT).toPx()
            when {
                targets.size * (target + lines[0]) <= available -> RailLabels(base.fontSize, all = true)
                targets.size * (target + lines[1]) <= available -> RailLabels(base.fontSize * capped, all = true)
                else -> RailLabels(base.fontSize * capped, all = false)
            }
        }
        Surface(color = MaterialTheme.colorScheme.surface) {
            Column(
                // fillMaxHeight before the scroll keeps its minimum height, so the destinations stay centred.
                Modifier.fillMaxHeight().width(IntrinsicSize.Max).widthIn(min = SIDEBAR_WIDTH)
                    .verticalScroll(rememberScrollState())
                    .windowInsetsPadding(NavigationRailDefaults.windowInsets).padding(vertical = Spacing.medium).selectableGroup(),
                horizontalAlignment = Alignment.CenterHorizontally,
                // Centred in the height: at the top, five targets left a tablet's bar empty below the middle.
                verticalArrangement = Arrangement.Center,
            ) {
                targets.forEach { (screen, icon, name) ->
                    val selected = chosen(screen)
                    if (!rail.all && !selected) {
                        WithTooltip(name, Modifier.fillMaxWidth()) {
                            RailTarget(false, name, null, colors, { onChoice(screen) }, Modifier.fillMaxWidth()) { icon() }
                        }
                    } else {
                        RailTarget(selected, name, rail.size, colors, { onChoice(screen) }, Modifier.fillMaxWidth()) { icon() }
                    }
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

/** Label size of the side bar, and whether every destination keeps its label or only the selected one. */
private class RailLabels(val size: TextUnit, val all: Boolean)

/**
 * The factor on the label size of the bottom bar, from the label widths at full size ([widths], px), the bar's
 * inner width [total] and the font scale [font]: as large as the widest label fits, at most [NAV_LABEL_MAX_SCALE]
 * times and at least once the normal size. Below that an ellipsis is easier to read than 7 sp.
 */
public fun navLabelScale(widths: List<Float>, total: Float, edge: Float, font: Float): Float {
    val ceiling = minOf(font, NAV_LABEL_MAX_SCALE) / font
    val floor = minOf(ceiling, 1f / font)
    val widest = widths.maxOrNull()?.takeIf { it > 0f } ?: return ceiling
    val share = total / widths.size - edge
    return (share / widest).coerceIn(floor, ceiling)
}

/**
 * Navigation labels grow with the system font only up to here: five labels at 200 % do not fit a phone's
 * width, and the content of the screen needs the large font more than the bar does.
 */
public const val NAV_LABEL_MAX_SCALE: Float = 1.3f

/** Material's gap between two NavigationBarItems; the labels have to fit without it. */
private val ITEM_GAP = 8.dp

/**
 * The label may use its whole item; 2 dp absorb rounding. More, and „Sammlung“ no longer
 * fitted a fifth of a phone at normal size.
 */
private val LABEL_SLACK = 2.dp

/** Distance of the outermost destinations to the screen edge. */
private val BAR_EDGE = 8.dp
private val SIDEBAR_WIDTH = 80.dp

/** Indicator size of a tab destination, as Material draws it. */
private val DISPLAY_WIDTH = 56.dp
private val DISPLAY_HEIGHT = 32.dp
