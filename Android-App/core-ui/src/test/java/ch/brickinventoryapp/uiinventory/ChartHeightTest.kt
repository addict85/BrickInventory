package ch.brickinventoryapp.uiinventory

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.uiinventory.finances.chartHeight
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The portfolio chart keeps its plot when the axis labels grow: 180 dp at normal font as before, more at 200 %.
 *
 * Counter-check (Robolectric locally, measured red): chartHeight() back to a fixed 180.dp → red „at 200 % …“.
 */
@RunWith(RobolectricTestRunner::class)
class ChartHeightTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun heightAt(font: Float): Dp {
        var height = 0.dp
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, font)) { height = chartHeight() }
        }
        compose.waitForIdle()
        return height
    }

    @Test
    fun `normal font keeps 180 dp`() = assertEquals(180.dp, heightAt(1f))

    @Test
    fun `at 200 percent the labels get their room and the plot keeps its own`() =
        assertEquals("at 200 % the chart grows by the labels' growth", 228.dp, heightAt(2f))
}
