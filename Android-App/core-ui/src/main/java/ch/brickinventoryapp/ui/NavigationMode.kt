package ch.brickinventoryapp.ui

import androidx.compose.material3.adaptive.currentWindowAdaptiveInfoV2
import androidx.compose.runtime.Composable
import androidx.window.core.layout.WindowSizeClass
import androidx.window.core.layout.computeWindowSizeClass

/** Where the tabs sit: at the bottom on the phone, as a side rail on wide or low windows. */
public enum class NavigationMode { BAR_BOTTOM, SIDEBAR }

/**
 * From the Material width class „medium" (600 dp) onward the tabs sit on the left: a bottom bar across the whole
 * tablet width pulls five destinations far apart. Below the height class „medium" (480 dp, a phone held sideways)
 * they sit on the left too, as a compact rail: a bottom bar would take a fifth of the little height there.
 * The font size does not decide: a phone keeps its labelled bottom bar (TabBar caps the labels).
 */
public fun navigationMode(size: WindowSizeClass): NavigationMode =
    if (size.isWidthAtLeastBreakpoint(WindowSizeClass.WIDTH_DP_MEDIUM_LOWER_BOUND) ||
        !size.isHeightAtLeastBreakpoint(WindowSizeClass.HEIGHT_DP_MEDIUM_LOWER_BOUND)
    ) {
        NavigationMode.SIDEBAR
    } else {
        NavigationMode.BAR_BOTTOM
    }

/** The size class of a window [widthDp] × [heightDp], with the breakpoints Material's adaptive info uses. */
public fun sizeClass(widthDp: Float, heightDp: Float): WindowSizeClass =
    WindowSizeClass.BREAKPOINTS_V1.computeWindowSizeClass(widthDp, heightDp)

/** The window decides, not the device: a tablet in split screen is narrow, a phone held sideways is low. */
@Composable
public fun currentNavigationMode(): NavigationMode = navigationMode(currentWindowAdaptiveInfoV2().windowSizeClass)

/** Lower bound of the width class „medium" per Material Design. */
public const val MIDDLE_WIDTH_DP: Float = 600f

/** Lower bound of the width class „expanded" per Material Design. */
internal const val LARGE_WIDTH_DP = 840f

/**
 * From „expanded" onward, list and detail sit side by side (Material: list-detail): on
 * the tablet, whoever compares three sets should not go back three times. The window is
 * measured, not the device.
 */
public fun listAndDetail(windowWidthDp: Float): Boolean = windowWidthDp >= LARGE_WIDTH_DP

/** From „expanded" onward, a detail page spreads across two columns. */
public fun twoColumn(windowWidthDp: Float): Boolean = windowWidthDp >= LARGE_WIDTH_DP
