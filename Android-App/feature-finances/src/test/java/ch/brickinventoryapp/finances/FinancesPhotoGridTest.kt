package ch.brickinventoryapp.finances

import androidx.compose.runtime.Composable
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.finances.ui.screens.FinanceRoute
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.uistate.loading
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

/**
 * Finances and vouchers with the sample data in three designs, light and dark, on phone and
 * tablet, in German (de-CH). CI compares against the references in src/test/screenshots; the
 * other variants are FinancesPhotoVariantsTest.
 *
 * Counter-check: a colour changed in Theme.kt → verifyRoborazziDebug red (measured on LoginPhotoGridTest).
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FinancesPhotoGridTest(private val design: String, private val dark: Boolean, private val device: String) {

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}-{1}-{2}")
        fun cases(): List<Array<Any>> = listOf("classic", "brick", "stud").flatMap { d ->
            listOf(false, true).flatMap { dk -> listOf("phone", "tablet").map { g -> arrayOf<Any>(d, dk, g) } }
        }
    }

    @get:Rule
    val compose = createComposeRule()

    private val world = FinancesWorld(ContextTexts(ApplicationProvider.getApplicationContext()))
    private val studio = PhotoStudio(compose, world::settle)
    private val images = SampleImages.loader(ApplicationProvider.getApplicationContext())
    private val before = Locale.getDefault()

    @After
    fun tearDown() {
        Locale.setDefault(before)
        world.close()
    }

    private fun photo(
        name: String,
        ready: () -> Boolean = { true },
        condition: () -> Any? = { null },
        content: @Composable () -> Unit
    ) {
        studio.showInGrid(name, design, dark, device, ready, condition, content)
        studio.photo(name, design, dark, device)
    }

    @Test
    fun finances() {
        val vm = world.finances().also {
            it.loadValuation()
            it.loadOverview("week")
        }
        // loadValuation() loads parts, figures and P&L only after the valuation.
        photo("finances", {
            vm.financeState.value.let {
                it.valuation != null && it.partsValuation != null &&
                    it.figsValuation != null && it.overview != null &&
                    !it.valuationLoad.loading && !it.overviewLoad.loading
            }
        }, { vm.financeState.value }) {
            FinanceRoute(vm = vm, imageLoader = images)
        }
    }

    @Test
    fun vouchers() {
        photo("vouchers") { Vouchers() }
    }
}
