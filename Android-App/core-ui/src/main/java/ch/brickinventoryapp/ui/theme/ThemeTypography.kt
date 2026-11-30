package ch.brickinventoryapp.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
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
 * The Material scale with a different family. Only the family is
 * swapped, no size and no weight — otherwise a theme change would shift the
 * whole UI, and SpacingScaleTest would be right to report it.
 */
private fun withFamily(f: FontFamily): Typography = Typography().let { t ->
    Typography(
        displayLarge = t.displayLarge.copy(fontFamily = f),
        displayMedium = t.displayMedium.copy(fontFamily = f),
        displaySmall = t.displaySmall.copy(fontFamily = f),
        headlineLarge = t.headlineLarge.copy(fontFamily = f),
        headlineMedium = t.headlineMedium.copy(fontFamily = f),
        headlineSmall = t.headlineSmall.copy(fontFamily = f),
        titleLarge = t.titleLarge.copy(fontFamily = f),
        titleMedium = t.titleMedium.copy(fontFamily = f),
        titleSmall = t.titleSmall.copy(fontFamily = f),
        bodyLarge = t.bodyLarge.copy(fontFamily = f),
        bodyMedium = t.bodyMedium.copy(fontFamily = f),
        bodySmall = t.bodySmall.copy(fontFamily = f),
        labelLarge = t.labelLarge.copy(fontFamily = f),
        labelMedium = t.labelMedium.copy(fontFamily = f),
        labelSmall = t.labelSmall.copy(fontFamily = f),
    )
}

/** The typography of the `noppe` theme: the same scale, a different font. */
internal val StudTypography: Typography = withFamily(NunitoFamily)
internal val BrandsTypography: Typography = withFamily(JakartaFamily)
