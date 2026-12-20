package ch.brickinventoryapp.parts

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import ch.brickinventoryapp.parts.ui.PartListUiState
import ch.brickinventoryapp.parts.ui.PlPart
import ch.brickinventoryapp.parts.ui.screens.PartsListScreen
import ch.brickinventoryapp.parts.ui.screens.buildListsGroups
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import coil3.ImageLoader
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The build list with the stock entered: above the list stands the color legend,
 * every row spells out "Benötigt" and "Vorhanden", and the minifigures stand in
 * their own group at the end instead of under "(Keine Farbe)" between the parts.
 *
 * Counter-checks (measured red as patches, Robolectric, in CI):
 *   build-list-without-legend      the legend is missing → red “above the list stands …”
 *   build-list-pill-as-character "Vorhanden" back to "8/12" → red “above the list stands …”
 *   build-list-figures-mixed  figures grouped by color again → red “the minifigures …”
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "de-rCH-w411dp-h2400dp-port-xxhdpi")
class BuildListLegendTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun text(id: Int, vararg a: Any) = compose.activity.getString(id, *a)

    private val brick = PlPart(
        partNumber = "3001",
        partName = "Brick 2 x 4",
        colorName = "Red",
        colorHex = "C91A09",
        colorId = 4,
        quantity = 12,
        imageUrl = null,
        present = 8
    )
    private val plate = PlPart(
        partNumber = "3020",
        partName = "Plate 2 x 4",
        colorName = "Light Bluish Gray",
        colorHex = "A0A5A9",
        colorId = 71,
        quantity = 30,
        imageUrl = null,
        present = 30
    )
    private val sticker = PlPart(
        partNumber = "75192stk01",
        partName = "Sticker Sheet",
        colorName = "",
        colorHex = null,
        quantity = 1,
        imageUrl = null,
        present = 0
    )
    private val luke = PlPart(
        partNumber = "sw0001",
        partName = "Luke Skywalker",
        colorName = "",
        colorHex = null,
        quantity = 1,
        imageUrl = null,
        isFig = true,
        present = 0
    )

    @Test
    fun `above the list stands the legend, the rows write out their quantities`() {
        compose.setContent {
            BrickInventoryManagerTheme {
                PartsListScreen(
                    listOf(brick, plate, luke).let { PartListUiState(parts = it, groups = buildListsGroups(it), generated = true) },
                    serverUrl = "",
                    imageLoader = ImageLoader.Builder(compose.activity).build(),
                    onScanBarcode = {}
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText(text(R.string.partslist_legend)).fetchSemanticsNode("legend missing")
        for (t in listOf(
            text(R.string.partslist_needed, "12"),
            text(R.string.partslist_present_of, "8", "12"),
            text(R.string.partslist_present, "30")
        )) {
            compose.onNodeWithText(t, useUnmergedTree = true).fetchSemanticsNode("„$t“ missing")
        }
        val header = compose.onNodeWithText(text(R.string.detail_minifigs), useUnmergedTree = true)
            .fetchSemanticsNode("no minifigure group").positionInRoot.y
        val figure = compose.onNodeWithText("Luke Skywalker", useUnmergedTree = true).fetchSemanticsNode().positionInRoot.y
        assertTrue("Hatch does not stand under the header „Minifiguren“", figure > header)
    }

    @Test
    fun `the minifigures form their own group at the end`() {
        val groups = buildListsGroups(listOf(luke, brick, sticker, plate))
        assertEquals(listOf("", "Light Bluish Gray", "Red", null), groups.map { it.color })
        assertEquals(listOf(sticker), groups.first().parts)
        assertEquals(listOf(luke), groups.last().parts)
    }
}
