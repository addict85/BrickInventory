package ch.brickinventoryapp.uiinventory

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.SetPriceView
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uiinventory.parts.ManualFigTile
import ch.brickinventoryapp.uiinventory.parts.ManualPartTile
import ch.brickinventoryapp.uiinventory.parts.MinifigCard
import ch.brickinventoryapp.uiinventory.parts.MinifigTableRow
import ch.brickinventoryapp.uiinventory.parts.PartCard
import ch.brickinventoryapp.uiinventory.parts.PartTableRow
import ch.brickinventoryapp.uiinventory.parts.PartsFilterEntry
import ch.brickinventoryapp.uiinventory.parts.PartsFilterRow
import ch.brickinventoryapp.uiinventory.setdetail.PriceFetch
import ch.brickinventoryapp.uiinventory.setdetail.setDetailHeroImage
import ch.brickinventoryapp.uiinventory.setdetail.setDetailPriceSection
import ch.brickinventoryapp.uiinventory.setdetail.setDetailStatChips
import ch.brickinventoryapp.uiinventory.setdetail.setDetailValueTiles
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import coil3.ImageLoader
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The owner's tiles, filter row and set-detail sections that the guest of a share sees alike, drawn on their own:
 * each tile and row opens what it shows, the filter row hands the chosen colour on, and the set detail's sections
 * show figures and prices and offer to load a failed price again.
 *
 * Counter-checks (15.12.2026, each alone, then reverted):
 *   A  PartTableRow with onClick dropped → red „each tile and row opens …“ (the row is no longer a click target)
 *   B  ManualFigTile's card without onEdit → red: the same test (figure not opened)
 *   C  PartsFilterRow's colour sheet not calling onColor → red „the filter row hands the chosen colour on“
 *   D  setDetailPriceSection's failure branch without onAgain → red „the set detail's sections …“
 *   E  setDetailHeroImage's clickable with {} instead of onZoom → red: the same test
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SharedOwnerPartsTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val opened = mutableListOf<String>()

    private fun text(id: Int) = compose.activity.getString(id)

    @Test
    fun `each tile and row opens what it shows`() {
        val loader = ImageLoader(compose.activity)
        val part =
            PartView(
                "3001",
                partName = "Brick 2 x 4",
                colorId = 5,
                colorName = "Red",
                colorHex = "C91A09",
                totalQuantity = 48,
                inSets = "10305-1"
            )
        val fig = FigureView("sw0001a", figName = "Battle Droid", quantity = 3)
        compose.setContent {
            BrickInventoryManagerTheme {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    PartCard(part, "", loader, { opened += "card" })
                    PartTableRow(part.copy(partName = "Plate"), "", loader, { opened += "row" })
                    MinifigCard(fig, "", loader, { opened += "fig card" })
                    MinifigTableRow(fig.copy(figName = "Lion Knight"), "", loader, { opened += "fig row" })
                    ManualPartTile(
                        ManualPartView(partNumber = "3020", partName = "Single plate", condition = Condition.USED),
                        "",
                        loader,
                        CurrencyCode.CHF
                    ) {
                        opened += "manual part"
                    }
                    ManualFigTile(
                        ManualMinifigView(figNumber = "cas432", figName = "Single knight", purchasePrice = Money.fromText("4.00")),
                        "",
                        loader,
                        CurrencyCode.CHF
                    ) {
                        opened += "manual fig"
                    }
                }
            }
        }
        for (name in listOf("Brick 2 x 4", "Plate", "Battle Droid", "Lion Knight", "Single plate", "Single knight")) {
            compose.onNode(hasText(name, substring = true) and hasClickAction()).performScrollTo().performClick()
        }
        assertEquals(listOf("card", "row", "fig card", "fig row", "manual part", "manual fig"), opened)
    }

    @Test
    fun `the filter row hands the chosen colour on`() {
        var chosen = ""
        compose.setContent {
            BrickInventoryManagerTheme {
                PartsFilterRow(
                    colors = listOf(PartsFilterEntry("Red", "Rot", 3), PartsFilterEntry("Blue", "Blau", 1)),
                    categories = listOf(PartsFilterEntry("Bricks", "Steine", 4)),
                    colorSelected = "",
                    categorySelected = "",
                    onColor = { chosen = it },
                    onCategory = {},
                )
            }
        }
        compose.onNodeWithText(text(R.string.parts_filter_color)).performClick()
        compose.onNode(hasText("Blau", substring = true)).performClick()
        assertEquals("Blue", chosen)
    }

    @Test
    fun `the set detail's sections show figures and prices and load a failed price again`() {
        var again = 0
        var zoomed = 0
        val set = SetView("75192-1", name = "Millennium Falcon", year = 2017, pieces = 7541, theme = "Star Wars", condition = Condition.NEW)
        val price = SetPriceView("75192-1", CurrencyCode.CHF, avgPrice = Money.fromText("899.00"))
        compose.setContent {
            BrickInventoryManagerTheme {
                val retry = mutableIntStateOf(0)
                val scope = rememberCoroutineScope()
                LazyColumn {
                    setDetailHeroImage(set, "https://img.example/75192.jpg", ImageLoader(compose.activity), retry, scope) { zoomed++ }
                    setDetailStatChips(set)
                    setDetailValueTiles(set, price, 20.0) { "CHF " + it?.toString() }
                    setDetailPriceSection(
                        PriceFetch(Load.Failure(ErrorClass.SERVER, Message.Text("weg")), Load.Loads),
                        null,
                        null,
                        CurrencyCode.CHF,
                    ) { again++ }
                }
            }
        }
        compose.onNodeWithText("2017", substring = true).assertExists()
        compose.onNodeWithText(text(R.string.detail_market_new)).assertExists()
        compose.onNode(hasContentDescription("Millennium Falcon") and hasClickAction()).performClick()
        compose.onNode(hasScrollToNodeAction()).performScrollToNode(hasText(text(R.string.common_retry)))
        compose.onNodeWithText(text(R.string.common_retry)).performClick()
        assertEquals(1 to 1, again to zoomed)
    }
}
