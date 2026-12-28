package ch.brickinventoryapp.collection

import androidx.activity.ComponentActivity
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.toSize
import ch.brickinventoryapp.collection.ui.screens.BarcodeScannerScreen
import ch.brickinventoryapp.collection.ui.screens.SCAN_FRAME
import ch.brickinventoryapp.collection.ui.screens.ScanStatus
import ch.brickinventoryapp.collection.ui.screens.ScannerHint
import ch.brickinventoryapp.collection.ui.screens.scannerHint
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The scanner never is a dead end: typing the number is offered the whole time, a scan
 * that finds nothing turns into advice after a while, and a camera that does not open says so.
 *
 * Counter-check:
 *   A  ScanFrame() without the height limit → red “hint, light, typing and close fit … in a flat window”
 *      (on a phone in landscape the width beside the buttons limits the frame before)
 * Counter-checks (not measured):
 *   the „Nummer eintippen“ button removed from the overlay → red “typing the number …”
 *   scannerHint() letting SLOW win over a running confirmation → red “the slow hint …”
 *   scannerHint() without the camera error first → red “a camera error …”
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class ScannerWayOutTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun `typing the number is offered while the camera is running`() {
        var typed = 0
        compose.setContent {
            BrickInventoryManagerTheme {
                BarcodeScannerScreen(onResult = {}, onDismiss = {}, onTypeIn = { typed++ }, withoutCamera = true)
            }
        }
        compose.waitForIdle()
        compose.onNode(hasText(compose.activity.getString(R.string.scanner_number_type_in)) and hasClickAction())
            .performClick()
        compose.waitForIdle()
        assertEquals(1, typed)
    }

    @Test
    fun `hint, light, typing and close fit beside or below the frame in portrait`() = everythingShows()

    @Test
    @Config(qualifiers = "de-rCH-w891dp-h411dp-land-xxhdpi")
    fun `hint, light, typing and close fit beside or below the frame in landscape`() = everythingShows()

    @Test
    @Config(qualifiers = "de-rCH-w1280dp-h800dp-land-xhdpi")
    fun `hint, light, typing and close fit beside or below the frame on a tablet`() = everythingShows()

    /** Two apps above each other on a tablet: only here the frame's height, not its width, decides. */
    @Test
    @Config(qualifiers = "de-rCH-w1280dp-h320dp-land-xhdpi")
    fun `hint, light, typing and close fit beside or below the frame in a flat window`() = everythingShows()

    /** Whole and apart: nothing cut at an edge of the window and nothing on top of the other. */
    private fun everythingShows() {
        compose.setContent {
            BrickInventoryManagerTheme { BarcodeScannerScreen(onResult = {}, onDismiss = {}, withoutCamera = true) }
        }
        compose.waitForIdle()
        val window = compose.onRoot().fetchSemanticsNode().boundsInRoot
        val parts = listOf(R.string.scanner_torch_on, R.string.scanner_number_type_in).map {
            compose.onNode(hasText(compose.activity.getString(it)) and hasClickAction())
        } + compose.onNodeWithContentDescription(compose.activity.getString(R.string.scanner_close)) +
            compose.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.LiveRegion)) +
            compose.onNodeWithTag(SCAN_FRAME)
        val places = parts.map { it.assertIsDisplayed().fetchSemanticsNode() }.map { Rect(it.positionInRoot, it.size.toSize()) }
        for (p in places) assertTrue("$p leaves $window", p.left >= 0 && p.top >= 0 && p.right <= window.right && p.bottom <= window.bottom)
        for ((i, p) in places.withIndex()) for (q in places.drop(i + 1)) assertFalse("$p lies on $q", p.overlaps(q))
    }

    @Test
    fun `the slow hint never covers a hit or a confirmation`() {
        assertEquals(ScannerHint.STATUS, scannerHint(frozen = false, cameraFailed = false, slow = false, status = ScanStatus.Aim))
        assertEquals(ScannerHint.SLOW, scannerHint(frozen = false, cameraFailed = false, slow = true, status = ScanStatus.Aim))
        assertEquals(ScannerHint.STATUS, scannerHint(frozen = false, cameraFailed = false, slow = true, status = ScanStatus.Confirming))
        assertEquals(ScannerHint.STATUS, scannerHint(frozen = true, cameraFailed = false, slow = true, status = ScanStatus.Aim))
    }

    @Test
    fun `a camera error beats every other hint`() {
        assertEquals(
            ScannerHint.CAMERA_ERROR,
            scannerHint(frozen = false, cameraFailed = true, slow = true, status = ScanStatus.Confirming)
        )
    }
}
