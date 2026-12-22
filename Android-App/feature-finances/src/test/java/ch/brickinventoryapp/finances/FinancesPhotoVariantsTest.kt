package ch.brickinventoryapp.finances

import android.content.Context
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.remember
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.finances.ui.screens.FinanceRoute
import ch.brickinventoryapp.finances.ui.screens.VouchersRoute
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.testing.PhotoStudio.Companion.ENGLISH
import ch.brickinventoryapp.ui.testing.PhotoStudio.Companion.level
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.uishell.auth.NoConfirmation
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.loading
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

/**
 * What FinancesPhotoGridTest does not cover, once each: English, font 200 %, the voucher form,
 * empty and failed finances and vouchers.
 *
 * Counter-check: a colour changed in Theme.kt → verifyRoborazziDebug red (measured on LoginPhotoGridTest).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FinancesPhotoVariantsTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = FinancesWorld(ContextTexts(ctx))
    private val studio = PhotoStudio(compose, world::settle)
    private val images = SampleImages.loader(ctx)
    private val before = Locale.getDefault()

    @After
    fun tearDown() {
        Locale.setDefault(before)
        world.close()
    }

    private fun financesPhoto(name: String, language: String? = PhotoStudio.GERMAN, font: Float = 1f) {
        val vm = world.finances().also {
            it.loadValuation()
            it.loadOverview("week")
        }
        studio.show(
            name,
            language = language,
            font = font,
            ready = {
                vm.financeState.value.let {
                    it.valuation != null &&
                        it.overview != null && !it.valuationLoad.loading && !it.overviewLoad.loading
                }
            },
            condition = { vm.financeState.value }
        ) { FinanceRoute(vm = vm, imageLoader = images) }
        studio.photo(name)
    }

    @Test fun financesEnglish() = financesPhoto("finances-en", language = ENGLISH)

    @Test fun financesFont200() = financesPhoto("finances-font200", font = 2.0f)

    @Test
    fun vouchersFont200() {
        studio.show("vouchers-font200", font = 2.0f) { Vouchers() }
        studio.photo("vouchers-font200")
    }

    @Test
    fun financesError() {
        studio.germanBeforeLoading()
        world.paths.codes["/api/v2/finance/valuation"] = 500
        val vm = world.finances().also { it.loadValuation() }
        studio.show("finances-error", ready = {
            vm.financeState.value.let {
                !it.valuationLoad.loading && !it.overviewLoad.loading &&
                    it.valuationLoad is Load.Failure
            }
        }, condition = { vm.financeState.value }) { FinanceRoute(vm = vm, imageLoader = images) }
        studio.pause()
        studio.photo("finances-error")
    }

    @Test fun voucherForm() = voucherFormPhoto(false)

    @Test fun voucherFormDark() = voucherFormPhoto(true)

    private fun voucherFormPhoto(dark: Boolean) {
        world.paths.responses["/api/v2/vouchers"] = """{"success":true,"vouchers":[]}"""
        val vm = world.vouchers()
        studio.show("voucher-form", dark = dark) {
            VouchersRoute(vm, remember { SnackbarHostState() }, NoConfirmation, onBack = {})
        }
        compose.onAllNodes(hasText(ctx.getString(R.string.vouchers_add)) and hasClickAction()).onFirst().performClick()
        compose.waitForIdle()
        studio.sheetRaise()
        // Recognized by the PIN field: the sheet's title also stands on the button below.
        studio.sheetPhoto(ctx.getString(R.string.vouchers_pin), "voucher-form", "classic", dark, "phone")
    }

    private fun financesEmptyPhoto(dark: Boolean, font: Float) {
        val name = level("finances-empty", font)
        world.paths.responses["/api/v2/finance/valuation"] = """{"success":true,"currency":"CHF","sets":[],
            "totals":{"min":"0.00","avg":"0.00","max":"0.00","qty_avg":"0.00"}}"""
        world.paths.responses["/api/v2/finance/pnl"] = """{"success":true,"currency":"CHF","totals":{"purchase":"0.00","current":"0.00",
            "grand_total":"0.00","sets_purchase":"0.00","positions":0,"positions_valued":0},"sets":[]}"""
        world.paths.responses["/api/v2/finance/overview"] = world.paths.responses["/api/v2/finance/overview"]!!
            .replace("\"enough_history\":true", "\"enough_history\":false")
        val vm = world.finances().also {
            it.loadValuation()
            it.loadOverview("week")
        }
        studio.show(
            name,
            dark = dark,
            font = font,
            ready = { vm.financeState.value.let { !it.valuationLoad.loading && !it.overviewLoad.loading } },
            condition = { vm.financeState.value }
        ) { FinanceRoute(vm = vm, imageLoader = images) }
        studio.pause()
        studio.photo(name, dark = dark)
    }

    @Test fun financesEmptyLight() = financesEmptyPhoto(false, 1f)

    @Test fun financesEmptyDark() = financesEmptyPhoto(true, 1f)

    @Test fun financesEmptyFont200() = financesEmptyPhoto(false, 2f)

    private fun vouchersErrorPhoto(dark: Boolean, font: Float) {
        val name = level("vouchers-error", font)
        studio.germanBeforeLoading()
        world.paths.codes["/api/v2/vouchers"] = 500
        val vm = world.vouchers()
        studio.show(name, dark = dark, font = font) { VouchersRoute(vm, remember { SnackbarHostState() }, NoConfirmation, onBack = {}) }
        studio.pause()
        studio.photo(name, dark = dark)
    }

    @Test fun vouchersErrorLight() = vouchersErrorPhoto(false, 1f)

    @Test fun vouchersErrorDark() = vouchersErrorPhoto(true, 1f)

    @Test fun vouchersErrorFont200() = vouchersErrorPhoto(false, 2f)
}
