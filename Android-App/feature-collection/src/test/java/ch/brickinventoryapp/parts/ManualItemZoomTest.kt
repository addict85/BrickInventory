package ch.brickinventoryapp.parts

import android.content.Context
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.parts.ui.PartsTarget
import ch.brickinventoryapp.parts.ui.screens.ManualItemDetailRoute
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.testing.ImageRequests
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Parts and figures captured by hand zoom like every other image: the detail's image carries the
 * „Bild vergrössern“ action, opens the full-screen zoom with the full resolution (an own upload's
 * preview loses its `_thumb`, a foreign image goes through the proxy), and without an image there
 * is nothing to zoom.
 *
 * Counter-checks (run here, :feature-collection:testDebugUnitTest, each alone):
 *   ManualItemDetailScreen never shows the ZoomableImageDialog → red “part …” and “figure …”
 *   PartDetailHeader `enabled = image != null` → `enabled = true` → red “without an image …”
 *   imageUrl via resolveThumbUrl instead of resolveFullUrlViaProxy → red “part …” (`_thumb` requested)
 */
@RunWith(RobolectricTestRunner::class)
class ManualItemZoomTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = PartsWorld(ContextTexts(ctx))

    @After fun tearDown() = world.close()

    private val zoom = SemanticsMatcher("zooms the image") {
        it.config.getOrNull(SemanticsActions.OnClick)?.label == ctx.getString(R.string.cd_image_enlarge)
    }

    private val zoomable = zoom and SemanticsMatcher("enabled") {
        it.config.getOrNull(SemanticsProperties.Disabled) == null
    }

    private fun open(kind: ItemKind, id: String, color: Int, name: String): ImageRequests {
        world.paths.responses["/api/v2/parts/manual"] = """{"success":true,"parts":[
            {"part_number":"3002","part_name":"Brick 2 x 3","color_id":5,"color_name":"Red","quantity":2,"user_id":1,
             "image_local":"/images/parts/3002-5_thumb.jpg"},
            {"part_number":"3003","part_name":"Brick 2 x 2","color_id":5,"color_name":"Red","quantity":1,"user_id":1}]}"""
        world.paths.responses["/api/v2/minifigs/manual"] = """{"success":true,"figs":[
            {"fig_number":"fig-000900","fig_name":"Hand Figure","quantity":1,"user_id":1,
             "image_url":"https://cdn.rebrickable.com/media/sets/fig-000900.jpg"}]}"""
        val images = ImageRequests(ctx)
        // The tab fills the list the detail reads; opened from the tab, it is already loaded.
        val parts = world.parts().also { it.loadParts() }
        val figures = world.figures().also { it.loadMinifigs() }
        val purchases = world.purchases()
        compose.setContent {
            BrickInventoryManagerTheme {
                ManualItemDetailRoute(
                    vm = purchases,
                    parts = parts,
                    figures = figures,
                    item = PartsTarget.ManualItemDetail(kind, id, color, ""),
                    imageLoader = images.loader,
                    onBack = {},
                    onNavigateToAcqMgmt = { _, _, _, _ -> },
                )
            }
        }
        // The name stands once the tab's list is loaded; before that the header shows no image yet.
        world.settle("detail", ready = { compose.onAllNodesWithText(name).fetchSemanticsNodes().isNotEmpty() }) {
            world.paths.requests
        }
        return images
    }

    /** Taps the image and returns the addresses the zoom asked for. */
    private fun tapZoom(images: ImageRequests): List<String> {
        val before = images.addresses.size
        compose.onNode(zoomable).performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription(ctx.getString(R.string.pdfview_zoom_in)).fetchSemanticsNode()
        assertTrue("the zoom requested nothing", images.addresses.size > before)
        return images.addresses.drop(before).distinct()
    }

    @Test
    fun `part captured by hand zooms to the full resolution of the own upload`() {
        val requested = tapZoom(open(ItemKind.PART, "3002", 5, "Brick 2 x 3"))
        assertEquals(1, requested.size)
        assertTrue(requested.single(), requested.single().endsWith("/images/parts/3002-5.jpg"))
    }

    @Test
    fun `figure captured by hand zooms through the image proxy`() {
        val requested = tapZoom(open(ItemKind.FIG, "fig-000900", 0, "Hand Figure"))
        assertEquals(1, requested.size)
        assertTrue(requested.single(), "/api/v2/img-proxy?url=https%3A%2F%2Fcdn.rebrickable.com" in requested.single())
    }

    @Test
    fun `without an image there is nothing to zoom`() {
        open(ItemKind.PART, "3003", 5, "Brick 2 x 2")
        assertEquals("no image action at all", 1, compose.onAllNodes(zoom).fetchSemanticsNodes().size)
        assertEquals("a placeholder offers the zoom", 0, compose.onAllNodes(zoomable).fetchSemanticsNodes().size)
    }
}
