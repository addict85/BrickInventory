package ch.brickinventoryapp.ui.theme

import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import ch.brickinventoryapp.model.appearance.Design

// Lets composables recognize whether the "Stein (Blau)" theme is active,
// so structural brick elements (stud lid, sage badges …) are only shown there.
public val LocalIsBrickTheme: ProvidableCompositionLocal<Boolean> = staticCompositionLocalOf { false }

// The same for the color fan: only there do the tiles carry a
// theme stripe. A dedicated flag instead of a comparison against the
// theme name across the screens — otherwise every spot would have to know the
// name.
public val LocalIsColorSlotsTheme: ProvidableCompositionLocal<Boolean> = staticCompositionLocalOf { false }

/**
 * Does the tile carry a stud lid in the `noppe` theme? Like [LocalIsColorSlotsTheme]: the tile keeps
 * the same markup in every theme, only this Local adds the lid.
 */
public val LocalIsStudTheme: ProvidableCompositionLocal<Boolean> = staticCompositionLocalOf { false }

/**
 * Does the surface carry the gloss of the `hochglanz` theme? Separate from
 * [LocalIsStudTheme]: `hochglanz` is `noppe` in a different material; the tile
 * asks both, a Local with three states would force a case distinction everywhere.
 */
public val LocalIsGloss: ProvidableCompositionLocal<Boolean> = staticCompositionLocalOf { false }

// BrandBlue, BrandBlueDark, BrandBlueLight and BrandBlue50 live in
// DesignTokens.kt — generated from shared/design-tokens.json, so they can't
// drift apart from the web app. Same file, same package, so
// usable here without an import.

/** Colors of the brick decoration (studs, slate tile) — light or dark, see darkBrickDecor(). */
public data class BrickDecor(val studs: Color, val slate: Color, val onSlate: Color)

public val LocalBrickDecor: ProvidableCompositionLocal<BrickDecor> = staticCompositionLocalOf {
    BrickDecor(SlateBlueStud, SlateBlue, Color.White)
}

/**
 * The dark version of a design from the tokens (DarkTokens.kt). Same
 * mapping as WorkbenchColors, only with the design's brand colors.
 */
private fun darkSchema(theme: Design): ColorScheme = darkRoles(theme).let { r ->
    darkColorScheme(
        primary = Color(r.primary), onPrimary = Color(r.onPrimary),
        primaryContainer = Color(r.primaryContainer), onPrimaryContainer = Color(r.onPrimaryContainer),
        secondary = Color(r.secondary), onSecondary = Color(r.onSecondary),
        secondaryContainer = Color(r.secondaryContainer), onSecondaryContainer = Color(r.onSecondaryContainer),
        tertiary = Color(r.tertiary), onTertiary = Color(r.onTertiary),
        tertiaryContainer = Color(r.tertiaryContainer), onTertiaryContainer = Color(r.onTertiaryContainer),
        background = Color(r.background), surface = Color(r.surface), surfaceVariant = Color(r.surfaceVariant),
        onSurface = Color(r.onSurface), onSurfaceVariant = Color(r.onSurfaceVariant),
        outline = Color(r.outline), outlineVariant = Color(r.outlineVariant),
        error = Color(r.error),
    )
}

/**
 * The complete color scheme of a design, light or in its dark version.
 * `when` instead of nested conditions: another design costs one line.
 */
internal fun colorScheme(theme: Design, dark: Boolean = false): ColorScheme =
    if (dark && hasDarkVersion(theme)) {
        supplementRoles(
            darkSchema(theme).let {
                // Like light: `noppe` red is barely distinguishable from the error color in the dark.
                // Main color becomes the blue of the chart line, the containers take the blue steps
                // from classic, and the accent stays the amber of the base.
                if (theme == Design.STUD || theme == Design.GLOSSY) {
                    it.copy(
                        primary = Color(0xFF6AA8FF),
                        primaryContainer = Color(argb(darkToken(Design.CLASSIC, "b50") ?: "#13233d")),
                        onPrimaryContainer = Color(argb(darkToken(Design.CLASSIC, "b700") ?: "#a9caff"))
                    )
                } else {
                    it
                }
            },
            dark = true
        )
    } else {
        when (theme) {
            Design.BRICK -> BrickBlueColors
            Design.WORKBENCH -> WorkbenchColors
            Design.COLOR_FAN -> ColorSlotsColors
            // Glossy is `noppe` in a different material, not in different colors (`inherits`).
            Design.STUD, Design.GLOSSY -> StudColors
            Design.CLASSIC -> LightColors
        }.let { supplementRoles(it, dark = theme == Design.WORKBENCH) }
    }

/**
 * Surfaces with their own color that don't follow from a single material role: app bar, detail page bar, and
 * the market value and purchase price value tiles. In the dark always container roles (Material 3): the light
 * brand tones as a surface would glow on black, and the purchase price tile outshone the market value.
 */
public data class AccentSurfaces(
    val bar: Color,
    val onBar: Color,
    val detailBar: Color,
    val onDetailBar: Color,
    val market: Color,
    val onMarket: Color,
    val purchase: Color,
    val onPurchase: Color,
)

/**
 * One accent per design: only light "brick" carries colored bars and the web's petrol tile; otherwise bars on
 * surface, market value in the main color and purchase price neutral, so that the page's most important value
 * also stands out most (primaryContainer was as pale as the neutral tile in `farbfaecher` and `noppe`).
 */
internal fun accentSurfaces(theme: Design, dark: Boolean, s: ColorScheme): AccentSurfaces {
    val brick = theme == Design.BRICK && !dark
    // In the dark, primaryContainer (--b50) barely sits above surface; a quarter of the
    // main color mixed into surface gives a mid-dark tone like Material 3's step 30.
    val night = s.surface.luminance() < 0.2f
    val market = when {
        brick -> Petrol
        night -> lerp(s.surface, s.primary, 0.28f)
        else -> s.primary
    }
    return AccentSurfaces(
        bar = if (brick) s.primary else s.surface,
        onBar = if (brick) s.onPrimary else s.onSurface,
        detailBar = if (brick) s.secondary else s.surface,
        onDetailBar = if (brick) s.onSecondary else s.onSurface,
        market = market,
        onMarket = if (brick) Color.White else if (night) s.onSurface else s.onPrimary,
        // Purchase price like P&L on surface with border: two steps (market value highlighted,
        // the rest calm) instead of three card styles side by side.
        purchase = s.surface,
        onPurchase = s.onSurface,
    )
}

public val LocalAccentSurfaces: ProvidableCompositionLocal<AccentSurfaces> = staticCompositionLocalOf {
    accentSurfaces(Design.CLASSIC, false, LightColors)
}

/**
 * Status colors per design. `success` (success) also colors profit figures and
 * needs 4.5:1 as text on the surface.
 * Muted in the brick design, so it doesn't stick out next to sage green and sand.
 */
internal fun statusColorsFor(theme: Design, dark: Boolean = false): StatusColors = if (dark && hasDarkVersion(theme)) {
    darkRoles(theme).let { StatusColors(success = Color(it.success), warning = Color(it.warning), error = Color(it.error)) }
} else {
    when (theme) {
        // Warning draws bars and icons: 3:1 on every light surface (WCAG 1.4.11).
        Design.BRICK -> StatusColors(success = Color(0xFF4E7058), warning = Color(0xFF8C6A28), error = Color(0xFFA34B3C))
        Design.WORKBENCH -> StatusColors(success = Color(0xFF6FBF7F), warning = Color(0xFFD9A84E), error = Color(0xFFE07A72))
        else -> StatusColors(success = Color(0xFF166534), warning = Color(0xFF9A6B00), error = Color(0xFFB91C1C))
    }
}

/**
 * Fills the roles the palettes leave open from their own colours, between surface and onSurface. Material3
 * would fill them with its purple base, and dialogs, menus, snackbar and fields read exactly these roles.
 */
internal fun supplementRoles(s: ColorScheme, dark: Boolean): ColorScheme {
    fun level(share: Float) = lerp(s.surface, s.onSurface, share)
    // Dialogs and menus sit on the container steps and carry text in primary,
    // error and onSurfaceVariant; the steps are compressed until all hold 4.5:1.
    val font = listOf(s.primary, s.error, s.onSurfaceVariant)
    var scale = 1f
    while (scale > 0.3f && font.any { contrast(it, level(LEVEL_HIGHEST * scale)) < TEXT_CONTRAST }) scale -= 0.05f
    fun container(share: Float) = level(share * scale)
    return s.copy(
        onBackground = s.onSurface,
        surfaceTint = s.primary,
        surfaceContainerLowest = if (dark) s.background else s.surface,
        surfaceContainerLow = container(0.025f),
        surfaceContainer = container(0.05f),
        surfaceContainerHigh = container(0.075f),
        surfaceContainerHighest = container(LEVEL_HIGHEST),
        surfaceDim = if (dark) s.background else level(0.08f),
        surfaceBright = if (dark) level(0.12f) else s.surface,
        inverseSurface = s.onSurface,
        inverseOnSurface = s.surface,
        // The snackbar action: lightened or darkened until it reaches 4.5:1.
        inversePrimary = withContrast(lerp(s.primary, if (dark) Color.Black else Color.White, 0.45f), s.onSurface),
        // Material sets #690005 in the dark, only 4.48:1 on the light error tones.
        onError = if (dark) s.background else Color.White,
        errorContainer = lerp(s.error, s.surface, 0.85f),
        onErrorContainer = lerp(s.error, s.onSurface, 0.5f),
    )
}

private const val LEVEL_HIGHEST = 0.10f
internal const val TEXT_CONTRAST = 4.5f
internal const val GRAPHIC_CONTRAST = 3f

/**
 * Chart colors of a design for its color scheme [s]. The axis text
 * ([ChartColors.muted]) is onSurfaceVariant: a slate gray like #94A3B8 reaches
 * only 2.1:1 on white, and text must hit 4.5:1 like everything else.
 */
internal fun chartColors(theme: Design, dark: Boolean, s: ColorScheme): ChartColors {
    val muted = s.onSurfaceVariant
    return if (dark && hasDarkVersion(theme)) {
        darkRoles(theme).let {
            ChartColors(
                Color(it.chartNew),
                Color(it.chartUsed),
                line = Color(it.chartNew),
                raster = Color(it.chartRaster),
                muted = muted
            )
        }
    } else {
        when (theme) {
            Design.BRICK -> ChartColors(
                ChartNewBrick,
                ChartUsedBrick,
                line = ChartNewBrick,
                raster = Color(0xFFE0DACE),
                muted = muted
            )
            // On a dark background the grid must be LIGHTER than the background, not
            // darker — otherwise it disappears.
            Design.WORKBENCH -> ChartColors(
                ChartNewWorkbench,
                ChartUsedWorkbench,
                line = ChartNewWorkbench,
                raster = Color(0xFF2C261E),
                muted = muted
            )
            // Farbfaecher and `noppe` color themes or tiles, NOT states: new stays
            // blue, used amber/orange, so the color systems don't get confused.
            Design.COLOR_FAN -> ChartColors(ChartNewColorFan, ChartUsedColorFan, muted = muted)
            // The web's orange (ChartUsedStud) reaches only 2.6:1 on white; as a line it needs 3:1.
            Design.STUD, Design.GLOSSY -> ChartColors(
                ChartNewStud,
                ChartUsedStud.let { withContrast(it, s.surface, GRAPHIC_CONTRAST) },
                raster = Color(0xFFE4E8EF),
                muted = muted
            )
            Design.CLASSIC -> ChartColors(ChartNewClassic, ChartUsedClassic, muted = muted)
        }
    }
}

/**
 * [systemColors]: Material You — colors from the system, shapes and text from
 * the design. The charts then take the scheme's roles so their colors match
 * the surface; the status colors stay, because profit must stay green.
 */
@Composable
public fun BrickInventoryManagerTheme(
    theme: Design = Design.DEFAULT,
    dark: Boolean = false,
    systemColors: Boolean = false,
    content: @Composable () -> Unit,
) {
    val isBrick = theme == Design.BRICK
    val context = androidx.compose.ui.platform.LocalContext.current
    val dynamic = systemColors && android.os.Build.VERSION.SDK_INT >= SYSTEM_COLORS_MIN_SDK
    val colors = remember(theme, dark, dynamic) {
        if (dynamic) systemSchema(context, dark) else colorScheme(theme, dark)
    }
    val chartColors = if (dynamic) {
        ChartColors(
            colors.primary,
            colors.tertiary,
            line = colors.primary,
            raster = colors.outlineVariant,
            muted = colors.onSurfaceVariant
        )
    } else {
        chartColors(theme, dark, colors)
    }
    val statusColors = if (dynamic) systemStatusColors(theme, dark, colors) else statusColorsFor(theme, dark)
    val brickDecor = if (dark && isBrick) {
        darkBrickDecor().let { BrickDecor(Color(it.studs), Color(it.slate), Color(it.onSlate)) }
    } else {
        BrickDecor(SlateBlueStud, SlateBlue, Color.White)
    }
    CompositionLocalProvider(
        LocalIsBrickTheme provides isBrick,
        LocalIsColorSlotsTheme provides (theme == Design.COLOR_FAN),
        LocalIsStudTheme provides (theme == Design.STUD || theme == Design.GLOSSY),
        LocalIsGloss provides (theme == Design.GLOSSY),
        LocalChartColors  provides chartColors,
        LocalStatusColors provides statusColors,
        LocalBrickDecor provides brickDecor,
        LocalAccentSurfaces provides accentSurfaces(theme, dark, colors),
    ) {
        MaterialTheme(
            colorScheme = colors,
            typography  = if (theme == Design.STUD || theme == Design.GLOSSY) StudTypography else BrandsTypography,
            content     = content
        )
    }
}

/** Only call from Android 12 on ([SYSTEM_COLORS_MIN_SDK]); the caller checks that. */
@android.annotation.SuppressLint("NewApi")
private fun systemSchema(context: android.content.Context, dark: Boolean): ColorScheme =
    if (dark) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)

/**
 * The status colors under system colors. Dark under a design with no dark version: classic's dark ones, otherwise
 * dark green would stand on a dark background. The surfaces come from the wallpaper, not from the design, so
 * each color is then kept readable on all of them ([readableOn]).
 */
internal fun systemStatusColors(theme: Design, dark: Boolean, scheme: ColorScheme): StatusColors {
    val base = if (dark && !hasDarkVersion(theme)) statusColorsFor(Design.CLASSIC, true) else statusColorsFor(theme, dark)
    return readableOn(base, scheme)
}

/**
 * A status color picked for the design's own surfaces can fall below its contrast on a wallpaper's: it moves away
 * from the surfaces (toward black on light ones, white on dark ones) until it holds on every container step,
 * profit and error as text (4.5:1), the warning as a graphic (3:1).
 */
internal fun readableOn(status: StatusColors, scheme: ColorScheme): StatusColors {
    val surfaces = listOf(
        scheme.surface,
        scheme.background,
        scheme.surfaceContainerLowest,
        scheme.surfaceContainerLow,
        scheme.surfaceContainer,
        scheme.surfaceContainerHigh,
        scheme.surfaceContainerHighest,
    )
    val away = if (scheme.surface.luminance() > HALF) Color.Black else Color.White
    fun reach(color: Color, target: Float): Color {
        var c = color
        repeat(STEPS) {
            if (surfaces.all { contrast(c, it) >= target }) return c
            c = lerp(c, away, STEP)
        }
        return c
    }
    return StatusColors(
        success = reach(status.success, TEXT_CONTRAST),
        warning = reach(status.warning, GRAPHIC_CONTRAST),
        error = reach(status.error, TEXT_CONTRAST),
    )
}

private const val HALF = 0.5f
private const val STEP = 0.05f
private const val STEPS = 40
