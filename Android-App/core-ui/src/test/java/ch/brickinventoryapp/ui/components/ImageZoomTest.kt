package ch.brickinventoryapp.ui.components

import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.ui.util.fmtShare
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The zoom of an image already in memory (a share's guest) is the app's zoom: the image named, the bar with
 * minus, factor and plus, and the close button.
 *
 * Counter-checks (14.12.2026, each alone, then reverted):
 *   A  the bitmap variant's Image without contentDescription → red „an image in memory …“ (no node with the name)
 *   B  ZoomFrame without ImageZoomBar → red: the same test (no factor, no plus)
 *   C  CloseButton calling {} instead of onDismiss → red: the same test (onDismiss never called)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ImageZoomTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun text(id: Int) = compose.activity.getString(id)

    @Test
    fun `an image in memory zooms with the app's bar and closes`() {
        var closed = 0
        compose.setContent {
            BrickInventoryManagerTheme { ZoomableImageDialog(ImageBitmap(8, 8), "Millennium Falcon") { closed++ } }
        }
        compose.onNodeWithTag(ZOOM_DIALOG_TAG).assertExists()
        compose.onNodeWithContentDescription("Millennium Falcon").assertExists()
        compose.onNodeWithText(fmtShare(1.0)).assertExists()
        compose.onNodeWithContentDescription(text(R.string.pdfview_zoom_in)).performClick()
        compose.onNodeWithText(fmtShare(1.5)).assertExists()
        compose.onNodeWithContentDescription(text(R.string.detail_close)).performClick()
        assertEquals(1, closed)
    }
}
