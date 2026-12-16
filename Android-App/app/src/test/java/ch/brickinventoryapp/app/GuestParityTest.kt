package ch.brickinventoryapp.app

import androidx.compose.ui.test.junit4.v2.createComposeRule
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A share's guest sees the owner's app: one collection (ParityRecords) through the owner's screens and through the
 * guest's (TLS repository, ShareViewModel, ShareScreen), compared text by text in screen order. Allowed apart: the
 * owner's controls that record or change, his storage, alert and the destinations a share has not (catalog,
 * „More“); the guest's banner. A tall phone window, so that every row of a list is composed.
 *
 * Counter-checks (15.12.2026, each alone, seen red, then reverted):
 *   A  ShareScreen's title nav_collection for the parts too → red „the parts …“ (frame: Sammlung instead of Teile)
 *   C  GuestSetResponse.priceView() without pnlAmount → red „the set detail …“ (only „+16.1%“ in the gain tile)
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "de-rCH-w411dp-h2000dp-xhdpi")
class GuestParityTest {
    @get:Rule
    val compose = createComposeRule()

    private val parity = GuestParity(compose)

    @After
    fun tearDown() = parity.close()

    private fun same(area: ParityArea) {
        val (owner, guest) = parity.show(area, "phone-${area.name.lowercase()}")
        assertEquals("${area.name}: the frame", parity.ownerFrame(owner.frame), parity.guestFrame(guest.frame))
        assertEquals("${area.name}: the area", parity.ownerArea(owner.area), parity.guestArea(guest.area))
    }

    @Test fun `the gallery with its counters and tiles`() = same(ParityArea.SETS)

    @Test fun `the set detail with its tiles, history, purchases and instructions`() = same(ParityArea.SET_DETAIL)

    @Test fun `the parts with the single ones first`() = same(ParityArea.PARTS)

    @Test fun `the minifigures`() = same(ParityArea.MINIFIGS)

    @Test fun `the wishlist`() = same(ParityArea.WANTED)

    @Test fun `the finances`() = same(ParityArea.FINANCES)
}
