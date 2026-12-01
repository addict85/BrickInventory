package ch.brickinventoryapp.ui

import androidx.compose.foundation.shape.CornerSize
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.unit.Density
import ch.brickinventoryapp.ui.theme.Shapes
import org.junit.Assert
import org.junit.Test

/**
 * The dimensions of an inventory tile live in ONE place.
 *
 * ── The finding ──────────────────────────────────────────────────────────────
 * The parts and minifigures tabs show the same grid. The dimensions stood as
 * numbers in both screens:
 *
 *     modifier = Modifier.width(112.dp).height(178.dp)
 *
 * and on top of that the same corner for the image above, twice:
 *
 *     .clip(RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp))
 *
 * Whoever changes one of them today has to find all occurrences. If one is off,
 * the grid breaks or the image overhangs the top corners — and both
 * only show up on a device.
 *
 * ── What was NOT merged ─────────────────────────────────────────
 * Only the geometry. The content of the two cards is different and should
 * stay that way: a different image source (minifigures with fallback to full
 * resolution), a different placeholder, a different quantity badge, and for parts
 * additionally the color dot. The same boundary that AppCard in Shapes.kt
 * already draws — it encapsulates the shell and leaves the inner padding to the caller.
 */
class TileDimensionsTest {

    /**
     * The tile image sits flush at the top of the card: its top corners have the
     * bar's radius, none at the bottom. Counter-check tile-image-own-radius (12.dp; kotlinc) → red here.
     */
    @Test
    fun `image corner and card shape share the radius`() {
        val size = Size(112f, 208f)
        val density = Density(2.75f)
        fun px(corner: CornerSize) = corner.toPx(size, density)
        Assert.assertEquals(px(Shapes.bar.topStart), px(Shapes.tileImageCorners.topStart), 0f)
        Assert.assertEquals(px(Shapes.bar.topEnd), px(Shapes.tileImageCorners.topEnd), 0f)
        Assert.assertTrue("the bar is round", px(Shapes.bar.topStart) > 0f)
        Assert.assertEquals("at the bottom the image has no corner", 0f, px(Shapes.tileImageCorners.bottomStart), 0f)
    }
}
