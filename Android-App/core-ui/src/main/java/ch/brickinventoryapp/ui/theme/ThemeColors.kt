package ch.brickinventoryapp.ui.theme

import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

// The colour schemes of the light designs and their accent colours. Apart from Theme.kt, which
// chooses a scheme per design and mode and hands it to MaterialTheme.

// Keep BrandRed for accents / G&V
internal val BrandRed        = Color(0xFFE63329)
internal val BrandRedDark    = Color(0xFFB5231C)
internal val BrandYellow     = Color(0xFFF5A800)

internal val LightColors = lightColorScheme(
    primary             = BrandBlue,
    onPrimary           = Color.White,
    // BrandBlue50 carried primary at only 4.24:1; the lighter tone holds 4.5:1.
    primaryContainer    = BrandBlueLight,
    onPrimaryContainer  = BrandBlueDark,
    secondary           = BrandBlueDark,
    onSecondary         = Color.White,
    secondaryContainer  = BrandBlueLight,
    onSecondaryContainer = BrandBlueDark,
    // BrandRed itself carries white text at only 4.3:1.
    tertiary            = BrandRedDark,
    onTertiary          = Color.White,
    tertiaryContainer   = Color(0xFFFFDAD6),
    onTertiaryContainer = BrandRedDark,
    // --s100 of the web app: Compose has three levels (background, surface,
    // surfaceVariant), the web has two. With --s50, background and surfaceVariant
    // would be equal, and labels and placeholders on top of it would disappear.
    background          = Color(0xFFF1F5F9),  // --s100
    surface             = Color.White,
    surfaceVariant      = Color(0xFFF8FAFC),
    onSurface           = Color(0xFF1E293B),
    // --s600 instead of --s500: secondary text also sits on the container levels.
    onSurfaceVariant    = Color(0xFF475569),
    // outline borders controls (text fields) and needs 3:1 against any
    // surface; the light tone is only good for dividers.
    outline             = Color(0xFF748399),
    outlineVariant      = Color(0xFFE2E8F0),
    error               = Color(0xFFB91C1C),
)

// ── Brick theme (blue) — muted slate blue, matching the web app ──────────────
// SlateBlue, SlateBlueDark, SlateBlueLight and Petrol live in
// DesignTokens.kt (generated, see above).
internal val PetrolLight      = Color(0xFFCFE3E8)
internal val BrickSand        = Color(0xFFE9DED0)  // "Used" accent (container)
internal val BrickSandText    = Color(0xFF5C4A2E)
public val BrickSay: Color        = Color(0xFFE1EBE2)  // "New" accent (container, sage green)
public val BrickSayText: Color    = Color(0xFF4A6B52)
internal val BrickStud        = Color(0xFF6E8CB0)  // stud and cap colour (light slate)

internal val BrickBlueColors = lightColorScheme(
    primary             = SlateBlue,
    onPrimary           = Color.White,
    primaryContainer    = SlateBlueLight,
    onPrimaryContainer  = SlateBlueDark,
    secondary           = Petrol,
    onSecondary         = Color.White,
    secondaryContainer  = BrickSand,
    onSecondaryContainer = BrickSandText,
    tertiary            = Petrol,
    onTertiary          = Color.White,
    tertiaryContainer   = PetrolLight,
    onTertiaryContainer = Color(0xFF204A54),
    background          = Color(0xFFE9EEF3),
    surface             = Color.White,
    surfaceVariant      = Color(0xFFEEF1F5),
    onSurface           = Color(0xFF26323F),
    onSurfaceVariant    = Color(0xFF56616E),
    outline             = Color(0xFF768391),
    outlineVariant      = Color(0xFFCDD7E2),
    // The same tone as the "error" status color; #C0564E carried white text at only 4.48:1.
    error               = Color(0xFFA34B3C),
)

// ── Chart colors per state ────────────────────────────────────────────────
/**
 * Colors of the history lines from the theme, like --chart-new/--chart-used on the web. In the brick theme,
 * sage green and sand, the same colors as the condition badges, as a solid tone, because the containers would
 * barely be visible on a white background. The defaults of [line] and [raster] are the classic values;
 * [muted] is for text (axes, hints) and therefore comes from [chartColors].
 */
public data class ChartColors(
    val new: Color,
    val used: Color,
    val line: Color = Color(0xFF2563EB),
    val raster: Color = Color(0xFFE2E8F0),
    val muted: Color = Color(0xFF56616E),
)

// The four Chart*-colors live in DesignTokens.kt (generated, see above) —
// including the reasoning for why the used line is sand in the brick theme.

// Workbench (dark): darkColorScheme, because some components (text-field borders,
// ripple) read their brightness from it. Values as in `themes/werkbank.css`: warm graphite
// and brass instead of anthracite with blue, otherwise it would match „Classic dark“ (DarkTokens.kt).
internal val WorkbenchColors = darkColorScheme(
    primary              = WorkbenchAzure,
    onPrimary            = Color(0xFF1E1608),
    primaryContainer     = WorkbenchAzureDark,
    onPrimaryContainer   = WorkbenchAzureLight,
    secondary            = Color(0xFFC9963F),
    onSecondary          = Color(0xFF1E1608),
    secondaryContainer   = Color(0xFF2A2418),
    onSecondaryContainer = Color(0xFFD9A84E),
    tertiary             = Color(0xFFD9A84E),
    onTertiary           = Color(0xFF241C0C),
    tertiaryContainer    = Color(0xFF2A2418),
    onTertiaryContainer  = Color(0xFFD9A84E),
    background           = Color(0xFF17140F),
    surface              = Color(0xFF211C16),
    // Must differ from surface — the same reasoning as in the
    // base theme: surfaces that sit WITH surfaceVariant ON surface
    // would otherwise disappear.
    surfaceVariant       = Color(0xFF2C261E),
    onSurface            = Color(0xFFECE4D8),
    onSurfaceVariant     = Color(0xFFA89C8B),
    outline              = Color(0xFFA89C8B),
    outlineVariant       = Color(0xFF3A3127),
    error                = Color(0xFFE07A72),
)

// ── Color fan ─────────────────────────────────────────────────────────────
//
// Gray control: the brand color here is near-black, so the
// theme colors (FanColors in DesignTokens.kt) are the only colorful
// surfaces and thus mean something.
internal val ColorSlotsColors = lightColorScheme(
    primary              = FanInk,
    onPrimary            = Color.White,
    primaryContainer     = FanInkLight,
    onPrimaryContainer   = FanInkDark,
    secondary            = Color(0xFF5A5A5A),
    onSecondary          = Color.White,
    secondaryContainer   = Color(0xFFE8E8E8),
    onSecondaryContainer = Color(0xFF2B2B2B),
    tertiary             = Color(0xFF5A5A5A),
    onTertiary           = Color.White,
    tertiaryContainer    = Color(0xFFE8E8E8),
    onTertiaryContainer  = Color(0xFF2B2B2B),
    background           = Color(0xFFFAFAFA),
    surface              = Color.White,
    surfaceVariant       = Color(0xFFF4F4F4),
    onSurface            = Color(0xFF2B2B2B),
    onSurfaceVariant     = Color(0xFF5E5E5E),
    outline              = Color(0xFF7F7F7F),
    outlineVariant       = Color(0xFFE6E6E6),
    error                = Color(0xFFB91C1C),
)

// Noppe: white surfaces, ink edge; values from DesignTokens.kt.
// `outline` is the INK, because in this theme the border carries it, not the shadow.
// Red appears in no role, only on the stud lids: in the value card, the „New“ badge
// and buttons it read as loss or error. Blue leads, yellow is the accent.
private val StudBlue = Color(0xFF1A5FB8)
private val StudBlueLight = Color(0xFFE3EDFA)
private val StudYellowLight = Color(0xFFFFF3C4)
private val StudOchre = Color(0xFF7A5200)

internal val StudColors = lightColorScheme(
    primary              = StudBlue,
    onPrimary            = Color.White,
    primaryContainer     = StudBlueLight,
    onPrimaryContainer   = StudInk,
    secondary            = StudInk,
    onSecondary          = Color.White,
    secondaryContainer   = Color(0xFFEEF1F6),
    onSecondaryContainer = StudInk,
    tertiary             = StudOchre,
    onTertiary           = Color.White,
    tertiaryContainer    = StudYellowLight,
    onTertiaryContainer  = StudInk,
    background           = Color(0xFFEEF1F6),
    surface              = Color.White,
    surfaceVariant       = Color(0xFFF7F9FC),
    onSurface            = StudInk,
    onSurfaceVariant     = Color(0xFF5A6270),
    outline              = StudInk,
    // Fixed here: the light gray that supplementRoles() would blend from surface and onSurface.
    outlineVariant       = Color(0xFFD7D8DA),
    error                = Color(0xFFB91C1C),
)

public val LocalChartColors: ProvidableCompositionLocal<ChartColors> = staticCompositionLocalOf {
    ChartColors(new = ChartNewClassic, used = ChartUsedClassic)
}
