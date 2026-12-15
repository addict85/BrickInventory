package ch.brickinventoryapp.uiinventory

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import ch.brickinventoryapp.uiinventory.finances.PlotEdges
import ch.brickinventoryapp.uiinventory.finances.labelPlace
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Where the purchase price label of the finances chart stands: beside its dashed line, never on it, never in
 * the date row and, where possible, not on the curve. A plot 0…1000 wide and 0…400 high, a label 200 × 40.
 *
 * Counter-checks (each alone, seen red):
 *   crosses() always false → red “a curve through the right place …”, “a curve that passes straight …”
 *     and “when the curve runs along the line everywhere …”
 *   the zipWithNext() check removed → red “a curve that passes straight through the box …”
 */
class PurchaseLabelPlaceTest {

    private val plot = PlotEdges(left = 0f, right = 1000f, bottom = 400f)
    private val box = Size(200f, 40f)
    private val clear = 6f

    private fun line(vararg ys: Float) = ys.mapIndexed { i, y -> Offset(i * 1000f / (ys.size - 1), y) }

    @Test
    fun `at the bottom edge the label stands above its line, clear of it and not in the date row`() {
        val p = labelPlace(line = 400f, box, clear, plot, line(100f, 80f, 60f))
        assertEquals(800f, p.at.x)
        assertEquals("above with the gap", 400f - clear - 40f, p.at.y)
        assertFalse(p.overCurve)
    }

    @Test
    fun `at the top edge there is no room above, the label goes below`() {
        val p = labelPlace(line = 0f, box, clear, plot, line(300f, 320f, 350f))
        assertEquals(clear, p.at.y)
        assertEquals(800f, p.at.x)
    }

    @Test
    fun `a curve through the right place moves the label to the left`() {
        // The curve ends just above the line on the right and stays low on the left.
        val p = labelPlace(line = 300f, box, clear, plot, line(390f, 380f, 270f))
        assertEquals("left, with the gap from the axis", clear, p.at.x)
        assertEquals(300f - clear - 40f, p.at.y)
        assertFalse(p.overCurve)
    }

    @Test
    fun `a curve that passes straight through the box counts as crossing`() {
        // From above the box at x=800 to below it at x=1000, no sample inside it.
        val p = labelPlace(line = 300f, box, clear, plot, listOf(Offset(0f, 390f), Offset(800f, 200f), Offset(1000f, 380f)))
        assertEquals(clear, p.at.x)
    }

    @Test
    fun `when the curve runs along the line everywhere the label stays above it on the right, over the curve`() {
        val p = labelPlace(line = 400f, box, clear, plot, line(370f, 375f, 372f))
        assertTrue(p.overCurve)
        assertEquals(800f, p.at.x)
        assertEquals(400f - clear - 40f, p.at.y)
    }
}
