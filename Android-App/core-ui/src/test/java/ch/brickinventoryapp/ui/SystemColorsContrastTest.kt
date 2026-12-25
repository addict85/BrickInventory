package ch.brickinventoryapp.ui

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.ui.theme.StatusColors
import ch.brickinventoryapp.ui.theme.systemStatusColors
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin

/**
 * System colors (Material You) put the wallpaper's surfaces under the app's own status colors. For several
 * wallpapers (seeds) the schemes are built the way Material 3 maps its tonal palettes to roles (tone = L*), light
 * and dark, under every design; then every text pair reaches 4.5:1 and every graphic 3:1. TextContrastTest does the
 * same for the designs' own colors.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  systemStatusColors() without readableOn() → red “status colors …” (e.g. classic profit on the tone-90 container)
 *
 * Counter-checks (planned, verify in test phase):
 *   B  readableOn() moving toward white on light surfaces → red “status colors …”
 *   C  readableOn() checking only surface → red “status colors …” on surfaceContainerHighest
 *   D  a seed palette built with tone = 100 - step (no L* mapping) → red “Material's own pairs …” (proves the model)
 */
class SystemColorsContrastTest {

    /** Wallpapers: blue, red, green, yellow, near gray, violet — hue in degrees, chroma in CIELAB units. */
    private val seeds = listOf(
        "blue" to (260.0 to 60.0),
        "red" to (25.0 to 70.0),
        "green" to (140.0 to 50.0),
        "yellow" to (90.0 to 70.0),
        "gray" to (0.0 to 6.0),
        "violet" to (300.0 to 50.0)
    )

    private data class Version(val name: String, val s: ColorScheme, val status: StatusColors)

    private val versions: List<Version> = seeds.flatMap { (seed, hc) ->
        listOf(false, true).flatMap { dark ->
            val scheme = scheme(hc.first, hc.second, dark)
            Design.entries.map { design ->
                Version("$seed/${if (dark) "dark" else "light"}/${design.identifier}", scheme, systemStatusColors(design, dark, scheme))
            }
        }
    }

    private fun k(a: Color, b: Color) = Contrast.ratio(a.toArgb(), b.toArgb())

    private fun surfaces(s: ColorScheme) = mapOf(
        "surface" to s.surface,
        "background" to s.background,
        "surfaceContainerLowest" to s.surfaceContainerLowest,
        "surfaceContainerLow" to s.surfaceContainerLow,
        "surfaceContainer" to s.surfaceContainer,
        "surfaceContainerHigh" to s.surfaceContainerHigh,
        "surfaceContainerHighest" to s.surfaceContainerHighest,
    )

    @Test
    fun `Material's own pairs hold on every seed`() {
        val error = versions.filter { it.name.endsWith("/classic") }.flatMap { f ->
            val s = f.s
            val text = surfaces(s).flatMap { (n, fl) ->
                listOf("onSurface/$n" to (s.onSurface to fl), "onSurfaceVariant/$n" to (s.onSurfaceVariant to fl))
            } + listOf(
                "onPrimary/primary" to (s.onPrimary to s.primary),
                "onPrimaryContainer/primaryContainer" to (s.onPrimaryContainer to s.primaryContainer),
                "onSecondaryContainer/secondaryContainer" to (s.onSecondaryContainer to s.secondaryContainer),
                "onTertiaryContainer/tertiaryContainer" to (s.onTertiaryContainer to s.tertiaryContainer),
                "primary/surface" to (s.primary to s.surface),
                "inverseOnSurface/inverseSurface" to (s.inverseOnSurface to s.inverseSurface),
            )
            val graphic = listOf(
                "outline/surface" to (s.outline to s.surface),
                "outline/surfaceContainerHigh" to (s.outline to s.surfaceContainerHigh),
            )
            text.mapNotNull { (n, p) -> k(p.first, p.second).takeIf { it < 4.5 }?.let { "${f.name}.$n %.2f".format(it) } } +
                graphic.mapNotNull { (n, p) -> k(p.first, p.second).takeIf { it < Contrast.FRAME }?.let { "${f.name}.$n %.2f".format(it) } }
        }
        assertTrue("the model scheme itself is off: $error", error.isEmpty())
    }

    @Test
    fun `status colors stay readable on the wallpaper's surfaces`() {
        val error = versions.flatMap { f ->
            surfaces(f.s).flatMap { (n, fl) ->
                listOfNotNull(
                    k(f.status.success, fl).takeIf { it < 4.5 }?.let { "${f.name}.success/$n %.2f".format(it) },
                    k(f.status.error, fl).takeIf { it < 4.5 }?.let { "${f.name}.error/$n %.2f".format(it) },
                    k(f.status.warning, fl).takeIf { it < Contrast.FRAME }?.let { "${f.name}.warning/$n %.2f".format(it) },
                )
            }
        }
        assertTrue("status colors below their contrast: $error", error.isEmpty())
    }

    /** Material's tonal spot: accent1 the seed, accent2 and the neutrals quieter, accent3 turned by 60°. */
    private fun scheme(hue: Double, chroma: Double, dark: Boolean): ColorScheme {
        fun a1(t: Int) = tone(hue, maxOf(chroma, 48.0), t)
        fun a2(t: Int) = tone(hue, 16.0, t)
        fun a3(t: Int) = tone(hue + 60, 24.0, t)
        fun n1(t: Int) = tone(hue, 4.0, t)
        fun n2(t: Int) = tone(hue, 8.0, t)
        return if (!dark) {
            lightColorScheme(
                primary = a1(40), onPrimary = a1(100), primaryContainer = a1(90), onPrimaryContainer = a1(10),
                inversePrimary = a1(80), secondary = a2(40), onSecondary = a2(100), secondaryContainer = a2(90),
                onSecondaryContainer = a2(10), tertiary = a3(40), onTertiary = a3(100), tertiaryContainer = a3(90),
                onTertiaryContainer = a3(10), background = n1(98), onBackground = n1(10), surface = n1(98), onSurface = n1(10),
                surfaceVariant = n2(90), onSurfaceVariant = n2(30), inverseSurface = n1(20), inverseOnSurface = n1(95),
                outline = n2(50), outlineVariant = n2(80), surfaceBright = n1(98), surfaceDim = n1(87),
                surfaceContainerLowest = n1(100), surfaceContainerLow = n1(96), surfaceContainer = n1(94),
                surfaceContainerHigh = n1(92), surfaceContainerHighest = n1(90),
            )
        } else {
            darkColorScheme(
                primary = a1(80), onPrimary = a1(20), primaryContainer = a1(30), onPrimaryContainer = a1(90),
                inversePrimary = a1(40), secondary = a2(80), onSecondary = a2(20), secondaryContainer = a2(30),
                onSecondaryContainer = a2(90), tertiary = a3(80), onTertiary = a3(20), tertiaryContainer = a3(30),
                onTertiaryContainer = a3(90), background = n1(6), onBackground = n1(90), surface = n1(6), onSurface = n1(90),
                surfaceVariant = n2(30), onSurfaceVariant = n2(80), inverseSurface = n1(90), inverseOnSurface = n1(20),
                outline = n2(60), outlineVariant = n2(30), surfaceBright = n1(24), surfaceDim = n1(6),
                surfaceContainerLowest = n1(4), surfaceContainerLow = n1(10), surfaceContainer = n1(12),
                surfaceContainerHigh = n1(17), surfaceContainerHighest = n1(22),
            )
        }
    }

    /** The color of lightness [tone] (CIELAB L*) in [hue], with as much of [chroma] as sRGB can show. */
    private fun tone(hue: Double, chroma: Double, tone: Int): Color {
        val h = Math.toRadians(hue)
        var c = chroma
        while (c > 0) {
            lab(tone.toDouble(), c * cos(h), c * sin(h))?.let { return it }
            c -= 1.0
        }
        return checkNotNull(lab(tone.toDouble(), 0.0, 0.0))
    }

    private fun lab(l: Double, a: Double, b: Double): Color? {
        val kappa = 24389.0 / 27
        val fy = (l + 16) / 116
        fun inverse(t: Double) = if (t * t * t > 216.0 / 24389) t * t * t else (116 * t - 16) / kappa
        val x = 0.95047 * inverse(fy + a / 500)
        val y = if (l > 8) fy * fy * fy else l / kappa
        val z = 1.08883 * inverse(fy - b / 200)
        val rgb = listOf(
            3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
            -0.9692660 * x + 1.8760108 * y + 0.0415560 * z,
            0.0556434 * x - 0.2040259 * y + 1.0572252 * z,
        )
        if (rgb.any { it < -GAMUT || it > 1 + GAMUT }) return null
        val (r, g, bl) = rgb.map { v ->
            val c = v.coerceIn(0.0, 1.0)
            (if (c <= 0.0031308) 12.92 * c else 1.055 * c.pow(1 / 2.4) - 0.055).toFloat()
        }
        return Color(r, g, bl)
    }

    private companion object {
        const val GAMUT = 1e-4
    }
}
