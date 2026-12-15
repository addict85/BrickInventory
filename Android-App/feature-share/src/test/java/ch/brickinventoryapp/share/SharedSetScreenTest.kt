package ch.brickinventoryapp.share

import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.dataapi.share.SharedSet
import ch.brickinventoryapp.dataapi.share.SharedSetDetail
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.screens.SharedSetScreen
import ch.brickinventoryapp.share.ui.viewmodel.SharedSetViewModel
import ch.brickinventoryapp.share.ui.viewmodel.address
import ch.brickinventoryapp.ui.components.ZOOM_DIALOG_TAG
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A shared set's detail through the real ViewModel against an in-memory server: its instructions as the owner's
 * detail lists them, a PDF to the app's viewer as this share's (guest session), a page without a file to the
 * browser, a set without instructions says so, and a gone session offers to try again.
 *
 * Counter-checks (14.12.2026, each alone, then reverted):
 *   A  SharedSetScreen's open() sending every instruction to the browser → red „a PDF opens in the viewer …“
 *      (nothing reached onOpenPdf)
 *   B  SharedSetViewModel.pdf() with the instruction's position instead of its id → red „a PDF opens in the
 *      viewer …“ (SharedPdf(…, 0))
 *   C  InstructionLine with onClick = {} → red „a PDF opens in the viewer …“ and „a page without a file …“
 *   D  the empty list without its sentence → red „a set without instructions says so“
 *   E  SharedSetScreen's Failure without the retry button → red „a gone session …“
 *   F  the set's SharedImage without zoomName → red „the set's image opens the app's zoom …“ (no click action)
 *   G  SharedImage without the ZoomableImageDialog → red: the same test (no zoom surface)
 *   H  (15.12.2026) SharedSetViewModel.pdf() without instruction.manual → red „the owner's own PDF opens …“
 *      (SharedPdf(…, 7, manual = false), the catalog's route)
 *   I  SharedPdf.address() always with "instructions" → red: the same test (the viewer's name for the PDF)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
// Real bitmaps: the zoom shows the image the guest session loaded.
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SharedSetScreenTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val server = FakeShares()
    private val opened = mutableListOf<SharedPdf>()

    private fun text(id: Int, vararg args: Any) = compose.activity.getString(id, *args)

    private fun show(image: (suspend (String) -> ImageBitmap?)? = null) {
        val saved = SavedStateHandle(mapOf("id" to "s1", "setNumber" to "75001-1"))
        val vm = SharedSetViewModel(server, Dispatchers.Unconfined, saved)
        compose.setContent {
            BrickInventoryManagerTheme {
                val state by vm.state.collectAsStateWithLifecycle()
                SharedSetScreen(
                    state,
                    vm.setNumber,
                    image ?: vm::image,
                    external = { it.takeIf { url -> url.startsWith("https://") } },
                    onOpenPdf = { opened += vm.pdf(it) },
                    onRetry = vm::retry,
                    onBack = {},
                )
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `a PDF opens in the viewer as this share's, with the instructions listed as in the owner's detail`() {
        show()
        assertEquals(listOf("set s1 75001-1"), server.calls)
        compose.onNodeWithText(text(R.string.detail_instructions_with_count, 3)).performScrollTo()
        compose.onNodeWithText("Heft 1").performScrollTo().performClick()
        assertEquals(listOf(SharedPdf("s1", "75001-1", 7)), opened)
        assertNull("a PDF went to the browser", shadowOf(compose.activity).nextStartedActivity)
    }

    @Test
    fun `the owner's own PDF opens through its own route, though its id is also a catalog one`() {
        show()
        compose.onNodeWithText("Eigenes Heft").performScrollTo().performClick()
        assertEquals(listOf(SharedPdf("s1", "75001-1", 7, manual = true)), opened)
        assertEquals("/api/v2/share/sets/75001-1/uploads/7", opened.single().address())
        assertNull("a PDF went to the browser", shadowOf(compose.activity).nextStartedActivity)
    }

    @Test
    fun `a page without a file goes to the browser`() {
        show()
        compose.onNodeWithText("Heft 2").performScrollTo().performClick()
        val started = shadowOf(compose.activity).nextStartedActivity
        assertEquals(Intent.ACTION_VIEW to "https://example.org/b", started?.action to started?.dataString)
        assertEquals(emptyList<SharedPdf>(), opened)
    }

    @Test
    fun `the set's image opens the app's zoom`() {
        server.set = ShareResult.Ok(SharedSetDetail(SharedSet("75001-1", "Geteiltes Set", 2020, null, null, 1, "N", "/images/sets/75001-1.jpg"), emptyList()))
        show(image = { ImageBitmap(8, 8) })
        compose.onNodeWithTag("shared-set-image").assertHasClickAction().performClick()
        compose.onNodeWithTag(ZOOM_DIALOG_TAG).assertExists()
    }

    @Test
    fun `a set's image that did not load opens no zoom`() {
        show(image = { null })
        compose.onNodeWithTag("shared-set-image").assertHasNoClickAction()
    }

    @Test
    fun `a set without instructions says so`() {
        server.set = ShareResult.Ok(SharedSetDetail(SharedSet("75001-1", "Geteiltes Set", 2020, "Probe", 50, 1, "N", null), emptyList()))
        show()
        compose.onNodeWithText(text(R.string.share_no_instructions)).performScrollTo()
        compose.onNodeWithTag("shared-instruction-7").assertDoesNotExist()
    }

    @Test
    fun `a gone session shows why and trying again asks the server anew`() {
        server.set = ShareResult.SessionInvalid
        show()
        compose.onNodeWithText(text(R.string.share_session_title)).assertExists()
        server.set = ShareResult.Ok(SharedSetDetail(SharedSet("75001-1", "Wieder da", 2020, null, null, 1, null, null), emptyList()))
        compose.onNodeWithText(text(R.string.common_retry)).performClick()
        compose.waitForIdle()
        assertEquals(2, server.calls.count { it.startsWith("set ") })
        // In the bar and in the head of the set.
        compose.onAllNodesWithText("Wieder da").assertCountEquals(2)
    }
}
