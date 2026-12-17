package ch.brickinventoryapp.ui

/** Where the tabs sit: at the bottom on the phone, as a side rail on wide windows. */
public enum class NavigationMode { BAR_BOTTOM, SIDEBAR }

/**
 * From the Material width class „medium" (600 dp) onward, the tabs sit on the left:
 * a bottom bar across the whole tablet width pulls five destinations far
 * apart. The font size does not decide: a phone keeps its labelled bottom bar (TabBar caps the labels).
 */
public fun navigationMode(windowWidthDp: Float): NavigationMode =
    if (windowWidthDp >= MIDDLE_WIDTH_DP) NavigationMode.SIDEBAR else NavigationMode.BAR_BOTTOM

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
