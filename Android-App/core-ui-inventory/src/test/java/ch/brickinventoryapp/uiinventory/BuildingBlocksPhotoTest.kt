package ch.brickinventoryapp.uiinventory

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.ui.test.junit4.v2.createComposeRule
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.uiinventory.ui.GalleryStatChip
import ch.brickinventoryapp.uiinventory.ui.MetricsSeries
import ch.brickinventoryapp.uiinventory.ui.SectionCard
import ch.brickinventoryapp.uiinventory.ui.StatChip
import ch.brickinventoryapp.uiinventory.ui.ValueTiles
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

/**
 * The building blocks the owner's detail pages and a share's guest view both draw, photographed once here:
 * a visual change shows in verifyRoborazziDebug for both paths at the same time. Light and dark, phone.
 *
 * Counter-check: StatChip's value without `FontWeight.Bold` → verifyRoborazziDebug red on "stat-chips".
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BuildingBlocksPhotoTest(private val dark: Boolean) {

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "dark={0}")
        fun cases(): List<Array<Any>> = listOf(arrayOf<Any>(false), arrayOf<Any>(true))
    }

    @get:Rule
    val compose = createComposeRule()

    private val studio = PhotoStudio(compose)
    private val before = Locale.getDefault()

    @After
    fun tearDown() = Locale.setDefault(before)

    private fun photo(name: String, content: @Composable () -> Unit) {
        studio.show(name, dark = dark, content = content)
        studio.photo(name, dark = dark)
    }

    @Test
    fun valueTiles() = photo("value-tiles") {
        ValueTiles(market = "CHF 812.50", purchase = "CHF 700.00", pnl = 16.1, pnlAmount = "+CHF 112.50")
    }

    @Test
    fun statChips() = photo("stat-chips") {
        MetricsSeries {
            StatChip("Jahr", "2017")
            StatChip("Teile", "4'016")
            GalleryStatChip(3, R.plurals.gallery_stat_sets)
        }
    }

    @Test
    fun sectionCard() = photo("section-card") {
        Column { SectionCard("Kauf") { StatChip("Bezahlt", "CHF 349.00") } }
    }
}
