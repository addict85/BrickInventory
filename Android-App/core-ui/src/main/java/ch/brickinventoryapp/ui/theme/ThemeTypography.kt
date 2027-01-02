package ch.brickinventoryapp.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.Hyphens
import ch.brickinventoryapp.resources.R

// The fonts of the designs with their own face (Nunito for `noppe`, Plus Jakarta Sans for the
// brands). Apart from the colours: a font change touches no colour scheme.

/**
 * Nunito, the font of the `noppe` theme: the system font stays
 * angular even at 900. Three static cuts instead of the variable one, which would need
 * FontVariation and thus a higher API level; the same shapes as public/vendor/fonts/ on the web.
 */
private val NunitoFamily = FontFamily(
    Font(R.font.nunito_regular, FontWeight.Normal),
    Font(R.font.nunito_bold, FontWeight.Bold),
    Font(R.font.nunito_black, FontWeight.Black),
)

/**
 * Plus Jakarta Sans — the web app's font (`styles.css` --font) for all
 * themes except `noppe`. Static cuts from the web app's variable
 * cut, for the same reason as with Nunito above.
 */
private val JakartaFamily = FontFamily(
    Font(R.font.plus_jakarta_sans_regular, FontWeight.Normal),
    Font(R.font.plus_jakarta_sans_medium, FontWeight.Medium),
    Font(R.font.plus_jakarta_sans_semibold, FontWeight.SemiBold),
    Font(R.font.plus_jakarta_sans_bold, FontWeight.Bold),
    Font(R.font.plus_jakarta_sans_extrabold, FontWeight.ExtraBold),
)

/**
 * With large text a long German word is wider than its card and was broken at any letter („Wertentwicklu|ng“).
 * Hyphenation only steps in where a word does not fit, in the language of the app.
 */
private fun TextStyle.readable(f: FontFamily) = copy(fontFamily = f, hyphens = Hyphens.Auto)

/**
 * The Material scale with a different family. Only the family is
 * swapped, no size and no weight — otherwise a theme change would shift the
 * whole UI.
 */
private fun withFamily(f: FontFamily): Typography = Typography().let { t ->
    Typography(
        displayLarge = t.displayLarge.readable(f),
        displayMedium = t.displayMedium.readable(f),
        displaySmall = t.displaySmall.readable(f),
        headlineLarge = t.headlineLarge.readable(f),
        headlineMedium = t.headlineMedium.readable(f),
        headlineSmall = t.headlineSmall.readable(f),
        titleLarge = t.titleLarge.readable(f),
        titleMedium = t.titleMedium.readable(f),
        titleSmall = t.titleSmall.readable(f),
        bodyLarge = t.bodyLarge.readable(f),
        bodyMedium = t.bodyMedium.readable(f),
        bodySmall = t.bodySmall.readable(f),
        labelLarge = t.labelLarge.readable(f),
        labelMedium = t.labelMedium.readable(f),
        labelSmall = t.labelSmall.readable(f),
    )
}

/** The typography of the `noppe` theme: the same scale, a different font. */
internal val StudTypography: Typography = withFamily(NunitoFamily)
internal val BrandsTypography: Typography = withFamily(JakartaFamily)
