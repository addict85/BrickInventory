package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.screens.SetDetailRoute
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.state.testing.SampleWorld
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.util.fmtMoney
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The set detail's gain tile shows the server's pnl_amount and computes nothing itself. The
 * server here says 99.00 although market (812.50) minus purchase (700.00) would be 112.50.
 *
 * Counter-check (run here): `price?.pnlAmount` in setDetailValueTiles back to market − purchase
 * → red “the server's amount” (0 instead of 1).
 * Counter-check (run here): `pnlAmount = pnlAmount.asMoney()` dropped from SetPriceResponse.asView()
 * → red “the server's amount” (0 instead of 1).
 */
@RunWith(RobolectricTestRunner::class)
class SetDetailGainTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = CollectionWorld(ContextTexts(ctx))

    @After
    fun tearDown() = world.close()

    private fun count(text: String) = compose.onAllNodesWithText(text, substring = true, useUnmergedTree = true)
        .fetchSemanticsNodes().size

    @Test
    fun `the gain tile shows the amount the server sends`() {
        world.paths.responses["/api/v2/sets/75192-1/price"] = """{"success":true,"set_number":"75192-1","currency":"CHF",
            "avg_price":812.5,"min_price":760.0,"max_price":880.0,"qty_avg_price":812.5,"pnl_amount":99.0}"""
        val vm = world.setDetail()
        PhotoStudio(compose, world::settle).show(
            "set-detail-gain",
            ready = { vm.setDetailState.value.let { it.setPrice != null && it.priceHistory != null && it.setDetail != null } },
            condition = { vm.setDetailState.value }
        ) {
            SetDetailRoute(
                setNumber = SampleWorld.SET,
                vm = vm,
                serverUrl = "",
                imageLoader = coil3.ImageLoader.Builder(ctx).build(),
                onBack = {},
                onDelete = {},
                addresses = NetworkAddressRules
            )
        }
        compose.waitForIdle()
        assertEquals("the server's amount", 1, count("+" + fmtMoney(99.0, CurrencyCode.CHF)))
        assertEquals("no amount of its own", 0, count("+" + fmtMoney(112.5, CurrencyCode.CHF)))
    }
}
