package ch.brickinventoryapp.parts

import androidx.compose.runtime.Composable
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.parts.ui.PlPart
import ch.brickinventoryapp.parts.ui.screens.PartListRow
import ch.brickinventoryapp.ui.testing.ImageRequests
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uiinventory.parts.MinifigCard
import ch.brickinventoryapp.uiinventory.parts.PartCard
import coil3.ImageLoader
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Part and figure tiles without a stored image load it through the server's proxy, never straight
 * from the CDN; the build list gets addresses PartList already resolved and must not wrap them twice.
 *
 * Counter-checks (measured red as patches, :feature-collection:testDebugUnitTest):
 *   part-tile-straight-to-cdn     PartCard passes part.imageUrl unresolved → red “a part tile …”
 *   build-list-wraps-twice        PartListRow sends the address through resolveThumbUrl → red “the build list …”
 */
@RunWith(RobolectricTestRunner::class)
class ImagesViaServerTest {

    @get:Rule
    val compose = createComposeRule()

    private fun requested(content: @Composable (ImageLoader) -> Unit): List<String> {
        val images = ImageRequests(ApplicationProvider.getApplicationContext())
        compose.setContent { BrickInventoryManagerTheme { content(images.loader) } }
        compose.waitForIdle()
        assertTrue("no image requested", images.addresses.isNotEmpty())
        return images.addresses.distinct()
    }

    private fun direct(addresses: List<String>) = addresses.filterNot { it.startsWith("$SERVER/api/v2/img-proxy?url=") }

    @Test
    fun `a part tile without a stored image asks the server's proxy`() {
        val part = PartView(partNumber = "3001", partName = "Brick 2 x 4", imageUrl = "$CDN/parts/3001.png")
        assertEquals(emptyList<String>(), direct(requested { PartCard(part, serverUrl = SERVER, imageLoader = it, onClick = {}) }))
    }

    @Test
    fun `a figure tile without a stored image asks the server's proxy`() {
        val figure = FigureView(figNumber = "sw0001a", figName = "Battle Droid", imageUrl = "$CDN/minifigs/sw0001a.png")
        assertEquals(emptyList<String>(), direct(requested { MinifigCard(figure, serverUrl = SERVER, imageLoader = it) }))
    }

    @Test
    fun `the build list loads the address it was given and puts the server only before a path`() {
        val proxied = "$SERVER/api/v2/img-proxy?url=https%3A%2F%2Fcdn.rebrickable.com%2Fparts%2F3001.png"
        fun row(address: String) = PlPart(
            partNumber = "3001",
            partName = "Brick 2 x 4",
            colorName = "Red",
            colorHex = "C91A09",
            quantity = 1,
            imageUrl = address
        )
        assertEquals(listOf(proxied), requested { PartListRow(row(proxied), SERVER, it) })
    }

    @Test
    fun `the build list puts the server before a stored path`() {
        val part = PlPart(
            partNumber = "3001",
            partName = "Brick 2 x 4",
            colorName = "Red",
            colorHex = "C91A09",
            quantity = 1,
            imageUrl = "/images/parts/3001.png"
        )
        assertEquals(listOf("$SERVER/images/parts/3001.png"), requested { PartListRow(part, SERVER, it) })
    }

    private companion object {
        const val SERVER = "http://nas:3000"
        const val CDN = "https://cdn.rebrickable.com/media"
    }
}
