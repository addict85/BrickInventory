package ch.brickinventoryapp.uiinventory

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.ChartPointView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.OverviewChartView
import ch.brickinventoryapp.model.domain.TimeTickView
import ch.brickinventoryapp.model.domain.ValueTickView
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.ui.theme.LocalChartColors
import ch.brickinventoryapp.uiinventory.finances.ChartTexts
import ch.brickinventoryapp.uiinventory.finances.PortfolioChart
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.time.Instant

/**
 * The chart draws what the server placed: the value curve in the line colour and the dashed purchase price line
 * with its label at the bottom edge, where the label used to sit on the dashes.
 *
 * Counter-checks (each alone, seen red):
 *   drawOverview() without drawPath(curve, …) → red “the curve is drawn”
 *   drawReference() returning before drawLine (dashes not drawn) → red “the purchase price line is drawn …”
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PortfolioChartDrawnTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun m(v: Double) = Money.from(v)!!

    private val chart = OverviewChartView(
        "week",
        monthly = false,
        enoughHistory = true,
        points = listOf(
            ChartPointView(Instant.parse("2026-10-27T00:00:00Z"), m(1510.0), 0.0, 0.1),
            ChartPointView(Instant.parse("2026-10-29T00:00:00Z"), m(1560.0), 1.0, 0.6),
        ),
        xTicks = listOf(TimeTickView(Instant.parse("2026-10-27T00:00:00Z"), 0.0, false)),
        yTicks = listOf(ValueTickView(m(1500.0), 0.0), ValueTickView(m(1600.0), 1.0)),
        referenceLine = ValueTickView(m(1500.0), 0.0),
        change = null,
    )

    private val texts = ChartTexts("CHF 1'560.00", listOf("27.10."), listOf("1'500", "1'600"), "Kaufpreis CHF 1'500.00", null, "Wert")

    @Test
    fun `the curve and the purchase price line are drawn`() {
        var line = Color.Unspecified
        var dashes = Color.Unspecified
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                line = LocalChartColors.current.line
                dashes = MaterialTheme.colorScheme.onSurface
                Box(Modifier.width(360.dp)) {
                    PortfolioChart(chart, texts, isLoading = false, selectedPeriod = "week", onPeriodChange = {})
                }
            }
        }
        compose.waitForIdle()
        val bitmap = compose.onRoot().captureToImage().asAndroidBitmap()
        val pixels = IntArray(bitmap.width * bitmap.height)
        bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
        assertTrue("the curve is drawn", pixels.count { it == line.toArgb() } > MIN_PIXELS)
        // A dashed row runs across the plot: 6 on, 4 off over most of the width. No line of text darkens that
        // much of one pixel row; anti-aliasing softens the dashes, hence the tolerance.
        val dark = dashes.toArgb()
        fun near(c: Int) = listOf(16, 8, 0).all { s -> kotlin.math.abs((c shr s and 0xFF) - (dark shr s and 0xFF)) < TOLERANCE }
        val dashedRows = (0 until bitmap.height).count { y ->
            (0 until bitmap.width).count { x -> near(pixels[y * bitmap.width + x]) } > bitmap.width * 2 / 5
        }
        assertTrue("the purchase price line is drawn ($dashedRows rows)", dashedRows > 0)
    }

    private companion object {
        /** A stroke across the plot, not a stray anti-aliasing pixel. */
        const val MIN_PIXELS = 50

        /** Per colour channel, for the dashes' anti-aliased edge. */
        const val TOLERANCE = 80
    }
}
