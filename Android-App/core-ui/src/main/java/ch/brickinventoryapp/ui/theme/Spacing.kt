package ch.brickinventoryapp.ui.theme

import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * The app's spacing scale — so spacing values have a name instead of standing as bare
 * numbers in the screens, like the web app's CSS classes.
 */
public object Spacing {
    /** Haarfein — Trennlinien, dicht gesetzte Plaketten. */
    public val hairline: Dp = 2.dp

    /** The smallest spacing that still reads as spacing. */
    public val tiny: Dp = 4.dp

    /** The app's most common spacing: between siblings in a row. */
    public val small: Dp = 8.dp

    /** Between groups within a card. */
    public val medium: Dp = 12.dp

    /** The inner padding of a card, the margin of a list. */
    public val large: Dp = 16.dp

    /** Zwischen Abschnitten eines Bildschirms. */
    public val veryLarge: Dp = 24.dp

    /** Before and after whatever should stand alone. */
    public val huge: Dp = 32.dp

    /**
     * The screens' side margin — 14 dp. Not a spacing between things, but the edge where a page begins; it
     * appears many times across the tree (ScopeFilterRow, search field, chip rows), and pulling it to 16
     * would be a design change at all of these spots.
     */
    public val edge: Dp = 14.dp
}
