package ch.brickinventoryapp.ui.theme

import androidx.compose.material3.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance

/** Colors of the navigation bar and side bar (MainScaffold). */
public data class TabColors(
    val bar: Color, val display: Color, val onDisplay: Color,
    val chosen: Color, val unselected: Color,
)

/**
 * Material's quiet secondaryContainer for the selected destination, mixed toward the main
 * color just far enough to stand out from bar and side bar (3:1, WCAG 1.4.11): as is it reached only
 * 1.03:1, and the full main color shouted louder than the content.
 */
public fun tabColors(s: ColorScheme): TabColors {
    val display = standingOut(s.secondaryContainer, s.primary, s.surfaceContainer, s.surface)
    val onDisplay = listOf(s.onSecondaryContainer, s.onPrimary, Color.Black, Color.White)
        .firstOrNull { contrast(it, display) >= TEXT_CONTRAST } ?: Color.White
    return TabColors(
        bar = s.surfaceContainer, display = display, onDisplay = onDisplay,
        chosen = s.primary, unselected = s.onSurfaceVariant,
    )
}

/** [color], mixed toward [toward] until it reaches 3:1 on both surfaces; the hue stays the design's. */
private fun standingOut(color: Color, toward: Color, bar: Color, side: Color): Color {
    var share = 0f
    var c = color
    while ((contrast(c, bar) < GRAPHIC_CONTRAST || contrast(c, side) < GRAPHIC_CONTRAST) && share < 1f) {
        share += 0.05f; c = lerp(color, toward, share)
    }
    return c
}

/**
 * Base tone of the loading tiles (Skeleton.kt), measured against the background
 * instead of surface: surfaceVariant and even surfaceContainerHighest sat only
 * 1.03–1.18:1 above background in the light designs, the tiles were barely visible.
 */
internal fun skeletonTone(s: ColorScheme, share: Float = 0.12f): Color = lerp(s.background, s.onSurface, share)

/** Contrast ratio per WCAG 2 (1 to 21). */
public fun contrast(a: Color, b: Color): Float {
    val la = a.luminance(); val lb = b.luminance()
    return (maxOf(la, lb) + 0.05f) / (minOf(la, lb) + 0.05f)
}

/** [color], mixed away from [against] step by step until it reaches [target]:1. */
internal fun withContrast(color: Color, against: Color, target: Float = TEXT_CONTRAST): Color {
    val gone = if (against.luminance() > 0.5f) Color.Black else Color.White
    var share = 0f
    var c = color
    while (contrast(c, against) < target && share < 1f) { share += 0.05f; c = lerp(color, gone, share) }
    return c
}

/**
 * The cap color of a tile in the `noppe` design.
 *
 * Position modulo six, exactly like `.sc:nth-child(6n+…)` in `themes/noppe.css`. It means NOTHING and only
 * gives rhythm — the explicit difference to [slotsTone] below, where the color IS the theme.
 */
public fun brickTone(position: Int): Color =
    BrickColors[((position % BrickColors.size) + BrickColors.size) % BrickColors.size]

/**
 * The tone of a LEGO theme in the `farbfaecher` design.
 *
 * Theme number modulo twelve, exactly like `--slots-tone` in the web app. Without a number there is no tone — then the
 * stripe stays off instead of showing a wrong one (the same rule as applyTheme(): no information changes nothing).
 */
public fun slotsTone(themeNumber: Int?): Color? =
    themeNumber?.let { FanColors[((it % FanColors.size) + FanColors.size) % FanColors.size] }
