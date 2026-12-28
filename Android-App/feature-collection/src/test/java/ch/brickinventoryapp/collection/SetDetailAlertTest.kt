package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.screens.setDetailAlertSection
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.AlertDirection
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PriceAlertView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The price-alert card of the set detail: what the user types or picks goes to the save call with
 * the condition shown, and a saved alert is described back in words.
 *
 * Counter-checks (seen red):
 *   A  onValueChange no longer calls onSet → red “typing a threshold …”
 *   B  the direction chip saves even without a threshold → red “a direction alone …”
 *   C  the saved text ignores `triggered` (always “aktiv”) → red “a saved alert …”
 *   D  the saved text always says “steigt über” → red “a saved alert …”
 *   E  the direction chip saves the alert's old direction (alert.direction) → red: the same test
 *   F  the saved text formats with the account's currency → red “an alert in another currency …”; its amount taken
 *      into the field → red there too (the new direction would save 900 CHF)
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w420dp-h900dp")
class SetDetailAlertTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    private data class Call(val direction: AlertDirection, val raw: String, val condition: Condition)

    private val calls = mutableListOf<Call>()

    private fun show(alerts: List<PriceAlertView>) {
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                LazyColumn {
                    setDetailAlertSection("75192-1", alerts, CurrencyCode.CHF, { _, d, raw, c -> calls += Call(d, raw, c) })
                }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `typing a threshold saves it for the condition shown`() {
        show(emptyList())
        compose.onNodeWithText(ctx.getString(R.string.detail_alert_hint)).assertExists()
        compose.onNode(hasSetTextAction()).performTextInput("500")
        compose.waitForIdle()
        assertEquals(Call(AlertDirection.BELOW, "500", Condition.NEW), calls.last())
    }

    @Test
    fun `a direction alone saves nothing`() {
        show(emptyList())
        compose.onNodeWithText(ctx.getString(R.string.detail_alert_chip_above)).performClick()
        compose.waitForIdle()
        assertEquals(emptyList<Call>(), calls)
    }

    @Test
    fun `a saved alert is described and a new direction keeps its threshold`() {
        show(listOf(alert(CurrencyCode.CHF)))
        val fired = ctx.getString(R.string.detail_alert_fired)
        val below = ctx.getString(R.string.detail_alert_below)
        val saved = compose.onAllNodesWithText(fired, substring = true, useUnmergedTree = true).fetchSemanticsNodes()
        assertEquals(1, saved.size)
        compose.onNodeWithText(below, substring = true, useUnmergedTree = true).assertExists()

        compose.onNodeWithText(ctx.getString(R.string.detail_alert_chip_above)).performClick()
        compose.waitForIdle()
        val call = calls.single()
        assertEquals(AlertDirection.OVER, call.direction)
        assertEquals(Condition.NEW, call.condition)
        assertTrue("threshold kept: ${call.raw}", call.raw.startsWith("900"))
    }

    @Test
    fun `an alert in another currency keeps it and its amount is not saved as the account's`() {
        show(listOf(alert(CurrencyCode.EUR)))
        compose.onNodeWithText("EUR", substring = true, useUnmergedTree = true).assertExists()
        compose.onNodeWithText(ctx.getString(R.string.detail_alert_chip_above)).performClick()
        compose.waitForIdle()
        assertEquals("no amount in the account's currency yet", emptyList<Call>(), calls)
    }

    private fun alert(currency: CurrencyCode) = PriceAlertView(
        setNumber = "75192-1",
        condition = Condition.NEW,
        direction = AlertDirection.BELOW,
        threshold = Money.from(900.0)!!,
        currencyCode = currency,
        triggered = true,
        lastAt = null,
        lastPrice = null,
        name = null,
        imageLocal = null,
        imageUrl = null,
        setImgUrl = null,
        owns = true,
    )
}
