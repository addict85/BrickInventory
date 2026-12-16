package ch.brickinventoryapp.app

import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import ch.brickinventoryapp.resources.R
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The same comparison on a tablet: the owner's side bar instead of the bottom bar, the gallery
 * keeping the detail's place, a tapped set's detail beside the list, not over it.
 *
 * Counter-checks (15.12.2026, each alone, seen red, then reverted):
 *   A  ShareScreen's navigation mode fixed to BAR_BOTTOM → red „the side bar …“ (Merkliste at the bottom) and
 *      „the gallery …“, „the parts“, „the finances“ (frame order)
 *   B  AreaTaps.set always opening the page (pages.set) → red „a tapped set …“ (no detail beside the list)
 *   C  ShareAreaRoute without the gallery's empty detail pane → red „the gallery …“ (no „Wähle ein Set …“ hint)
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "de-rCH-w1280dp-h1600dp-xhdpi")
class GuestParityTabletTest {
    @get:Rule
    val compose = createComposeRule()

    private val parity = GuestParity(compose)

    @After
    fun tearDown() = parity.close()

    private fun same(area: ParityArea) {
        val (owner, guest) = parity.show(area, "tablet-${area.name.lowercase()}")
        assertEquals("${area.name}: the frame", parity.ownerFrame(owner.frame), parity.guestFrame(guest.frame))
        assertEquals("${area.name}: the area", parity.ownerArea(owner.area), parity.guestArea(guest.area))
    }

    @Test fun `the gallery keeps the detail's place`() = same(ParityArea.SETS)

    @Test fun `the parts`() = same(ParityArea.PARTS)

    @Test fun `the finances`() = same(ParityArea.FINANCES)

    @Test
    fun `the side bar stands on the left, as the owner's`() {
        parity.show(ParityArea.FINANCES)
        val width = compose.onRoot().fetchSemanticsNode().boundsInRoot.width
        val tab = compose.onAllNodesWithText(parity.text(R.string.nav_wanted_short), useUnmergedTree = true).fetchSemanticsNodes()
            .single().boundsInRoot
        assertTrue("the wishlist destination at the left edge ($tab of $width)", tab.right < width * 0.2f)
    }

    @Test
    fun `a tapped set opens its detail beside the gallery`() {
        parity.show(ParityArea.SETS, "tablet-set-beside")
        compose.onNode(hasText("Millennium Falcon") and hasClickAction()).performClick()
        parity.waitFor("detail beside") { texts -> texts.any { it.contains(parity.text(R.string.detail_section_details)) } }
        // The gallery stays: its other tiles are still there, and the detail carries the set's title.
        assertTrue(compose.onAllNodesWithText("Baumhaus").fetchSemanticsNodes().isNotEmpty())
        assertTrue(compose.onAllNodesWithText("Millennium Falcon").fetchSemanticsNodes().size >= 2)
        parity.shot("guest-tablet-set-beside")
    }
}
