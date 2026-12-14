package ch.brickinventoryapp.ui.theme

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.ui.components.focusFrame

/**
 * Shapes and elevations in one place, like the colors via `colorScheme`: „make the cards rounder“ should be
 * one line, not fourteen spots. Not attached to `MaterialTheme(shapes = …)`, because that would also reshape
 * every component that currently uses the Material3 default.
 */
public object Shapes {
    /**
     * The corner radius of the bar, shared by [bar] and [tileImageCorners]: the
     * tile image sits flush at the top in the card; different radii would make it
     * stick out or leave a gap.
     */
    private val barRadius = 14.dp

    /** Cards and sections. */
    public val card: RoundedCornerShape = RoundedCornerShape(16.dp)

    /** Chips (filter, selection) — the most common shape in the tree. */
    public val chip: RoundedCornerShape = RoundedCornerShape(20.dp)

    /**
     * Input fields. Buttons have no shape of their own: they all carry the pill of the
     * Material default, so setup, sign-in and dialogs look alike.
     */
    public val field: RoundedCornerShape = RoundedCornerShape(12.dp)

    /** Tile images and smaller surfaces. */
    public val tile: RoundedCornerShape = RoundedCornerShape(10.dp)

    /** Hint bars and embedded surfaces. */
    public val bar: RoundedCornerShape = RoundedCornerShape(barRadius)

    /** Labels and small badges. */
    public val tag: RoundedCornerShape = RoundedCornerShape(8.dp)

    /** Very small badges (condition dots, counters). */
    public val brand: RoundedCornerShape = RoundedCornerShape(6.dp)

    /** Floating action buttons (FAB) in gallery, parts, minifigs. */
    public val fab: RoundedCornerShape = RoundedCornerShape(18.dp)

    /** Dividers and progress bars — nearly square. */
    public val stroke: RoundedCornerShape = RoundedCornerShape(2.dp)

    /** The top corners of a tile image — must match [bar]. */
    public val tileImageCorners: RoundedCornerShape = RoundedCornerShape(topStart = barRadius, topEnd = barRadius)

    /**
     * Dimensions of an inventory tile (parts and minifig tabs): both show
     * the same grid width, and only here do the numbers live, so none
     * silently drifts.
     */
    public val tileWidth: Dp = 112.dp

    /**
     * Height of the inventory tile, computed for the worst case with labelSmall (name
     * on two lines, color, price, note, condition, owner, image): 203 dp. 208 leaves a bit of room;
     * taller, fewer rows would fit on the screen.
     */
    public val tileHeight: Dp  = 208.dp

    /** Elevation of a flat card (lists, sections). */
    public val cardElevation: Dp = 1.dp

    /** Elevation of a highlighted card (sign-in, dialogs, key figures). */
    public val cardElevationHigh: Dp = 2.dp
}

/**
 * The card wrapper — shape, elevation, surface color, full width. The inner padding
 * stays with the caller, because it differed at the call sites.
 */
@Composable
public fun AppCard(
    modifier: Modifier = Modifier,
    /**
     * Make it tappable. Material3 has its own `Card` overload for this,
     * with a ripple indicator; a `clickable` on the non-tappable variant would look different.
     */
    onClick: (() -> Unit)? = null,
    /** What tapping does, for TalkBack („Double-tap to open details“). */
    onClickLabel: String? = null,
    content: @Composable ColumnScope.() -> Unit
) {
    val form = Shapes.card
    val survey = CardDefaults.cardElevation(defaultElevation = Shapes.cardElevation)
    val colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
    if (onClick == null) {
        Card(
            modifier = modifier.fillMaxWidth(),
            shape = form,
            elevation = survey,
            colors = colors,
            content = content
        )
    } else {
        // Card(onClick) sets no role; TalkBack didn't announce the tile as a button.
        val controls = Modifier.focusFrame(form).semantics {
            role = Role.Button
            onClick(label = onClickLabel) {
                onClick()
                true
            }
        }
        Card(
            onClick = onClick,
            modifier = modifier.fillMaxWidth().then(controls),
            shape = form,
            elevation = survey,
            colors = colors,
            content = content
        )
    }
}

/**
 * Colors with meaning that the Material scheme doesn't know („success“,
 * „warning“) — defined once instead of scattered, so they follow along with the
 * theme. The values per theme live in statusColorsFor() in Theme.kt.
 */
public data class StatusColors(
    val success: Color,
    val warning: Color,
    val error: Color,
)

public val LocalStatusColors: ProvidableCompositionLocal<StatusColors> = staticCompositionLocalOf {
    StatusColors(
        success  = Color(0xFF166534),
        warning = Color(0xFFE3B341),
        error  = Color(0xFFB91C1C),
    )
}
