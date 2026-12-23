package ch.brickinventoryapp.ui.screens

import android.Manifest
import android.app.Application
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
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
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * The camera hint of scanner and setup: it names what the camera is for, offers typing instead, and once the system
 * no longer asks, it says where to allow the camera and its button leads there. Whether the camera is allowed is
 * read from the system, again after every return to the screen.
 *
 * Counter-checks:
 *   A  CameraPermissionHint without the denied branch → red „a permanent denial says where to allow the camera“
 *   B  rememberCameraPermission() not re-reading on resume → red „the permission is read again on return …“
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH")
class CameraPermissionHintTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val taps = mutableListOf<String>()

    private fun text(id: Int) = compose.activity.getString(id)

    private fun show(denied: Boolean) {
        compose.setContent {
            BrickInventoryManagerTheme {
                Box(Modifier.background(Color.Black)) {
                    CameraPermissionHint("Für den Strichcode", "Nummer eintippen", { taps += "type" }, denied) { taps += "allow" }
                }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `the hint names the purpose and offers typing instead`() {
        show(denied = false)
        compose.onNode(hasText(text(R.string.scanner_camera_needed))).assertExists()
        compose.onNode(hasText("Für den Strichcode")).assertExists()
        compose.onNode(hasText(text(R.string.scanner_camera_locked))).assertDoesNotExist()
        compose.onNode(hasText(text(R.string.scanner_allow))).performClick()
        compose.onNode(hasText("Nummer eintippen")).performClick()
        assertEquals(listOf("allow", "type"), taps)
    }

    @Test
    fun `a permanent denial says where to allow the camera`() {
        show(denied = true)
        compose.onNode(hasText(text(R.string.scanner_camera_locked))).assertExists()
        compose.onNode(hasText(text(R.string.scanner_camera_settings))).performClick()
        assertEquals(listOf("allow"), taps)
    }

    @Test
    fun `the permission is read again on return to the screen`() {
        lateinit var permission: CameraPermission
        compose.setContent { permission = rememberCameraPermission() }
        compose.waitForIdle()
        assertFalse(permission.granted)
        assertFalse("not yet asked, so not locked", permission.permanentDenied)

        shadowOf(compose.activity.application as Application).grantPermissions(Manifest.permission.CAMERA)
        compose.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.STARTED)
        compose.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED)
        compose.waitForIdle()
        assertTrue(permission.granted)
    }
}
