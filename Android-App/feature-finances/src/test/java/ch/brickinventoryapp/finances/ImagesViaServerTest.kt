package ch.brickinventoryapp.finances

import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.ValuationSetView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.ui.testing.ImageRequests
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uiinventory.finances.financeFigRows
import ch.brickinventoryapp.uiinventory.finances.financePartRows
import ch.brickinventoryapp.uiinventory.finances.financeSetRows
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The finance rows of sets, parts and figures without a stored image load it through the
 * server's proxy, never straight from the CDN, which blocked the device itself.
 *
 * Counter-check (patch finance-row-straight-to-cdn): financeSetRows takes
 * set.imageUrl unresolved → red “every finance row without a stored image asks the server's proxy”.
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w411dp-h891dp-port-xxhdpi")
class ImagesViaServerTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `every finance row without a stored image asks the server's proxy`() {
        val images = ImageRequests(ApplicationProvider.getApplicationContext())
        val sets = ValuationView(
            sets = listOf(
                ValuationSetView(
                    setNumber = "75192-1",
                    name = "Millennium Falcon",
                    imageUrl = "$CDN/sets/75192-1.jpg"
                )
            )
        )
        val parts = PartsValuationView(
            parts = listOf(
                ManualPartView(
                    partNumber = "3001",
                    partName = "Brick 2 x 4",
                    colorId = 5,
                    imageUrl = "$CDN/parts/3001.png"
                )
            ),
            valueTotal = Money(0)
        )
        val figures = FiguresValuationView(
            figs = listOf(
                ManualMinifigView(
                    figNumber = "sw0001a",
                    figName = "Battle Droid",
                    imageUrl = "$CDN/minifigs/sw0001a.png"
                )
            ),
            valueTotal = Money(0)
        )
        compose.setContent {
            BrickInventoryManagerTheme {
                LazyColumn {
                    financeSetRows(
                        sets,
                        showSets = true,
                        serverUrl = SERVER,
                        imageLoader = images.loader,
                        fmtValue = { "" },
                        onSetClick = {}
                    )
                    financePartRows(
                        parts,
                        showParts = true,
                        serverUrl = SERVER,
                        imageLoader = images.loader,
                        fmtValue = { "" },
                        onManualClick = { _, _, _, _ -> }
                    )
                    financeFigRows(
                        figures,
                        showFigs = true,
                        serverUrl = SERVER,
                        imageLoader = images.loader,
                        fmtValue = { "" },
                        onManualClick = { _, _, _, _ -> }
                    )
                }
            }
        }
        compose.waitForIdle()
        assertEquals("not every row asked for its image: ${images.addresses}", 3, images.addresses.distinct().size)
        assertEquals(
            "straight to the CDN",
            emptyList<String>(),
            images.addresses.filterNot { it.startsWith("$SERVER/api/v2/img-proxy?url=") }
        )
    }

    private companion object {
        const val SERVER = "http://nas:3000"
        const val CDN = "https://cdn.rebrickable.com/media"
    }
}
