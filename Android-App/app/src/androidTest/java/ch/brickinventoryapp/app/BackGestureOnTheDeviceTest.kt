package ch.brickinventoryapp.app

import android.view.KeyEvent
import androidx.activity.BackEventCompat
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import ch.brickinventoryapp.ui.components.ListAndDetail
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The back handler of the two-pane view (ListAndDetail, also behind GalleryAndDetailRoute) on a real
 * Android: a back swipe that is cancelled leaves the detail open, a finished swipe closes it, and
 * only the next back (the key, through the window) leaves the list. The swipe arrives as the
 * system delivers it: started, progressed, then committed or cancelled.
 *
 * Counter-checks (no emulator here; the test copied to core-ui/src/test under Robolectric, the key
 * sent with dispatchKeyEvent, each on its own, 08.12.2026):
 *   BackHandler removed from ListAndDetail → red “a finished swipe closes the detail”
 *   onCloseDetail called in onBackStarted (PredictiveBackHandler) → red “a cancelled swipe keeps the detail”
 */
@RunWith(AndroidJUnit4::class)
class BackGestureOnTheDeviceTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private var left = 0
    private var open by mutableStateOf<String?>("10305-1")

    private fun show() = compose.setContent {
        BrickInventoryManagerTheme {
            Surface {
                // What lies below: the navigation that would leave the list.
                BackHandler { left++ }
                val current = open
                if (current != null) {
                    ListAndDetail(onCloseDetail = { open = null }, list = { Text("Liste") }, detail = { Text(current) })
                } else Text("Liste")
            }
        }
    }

    /** One event per frame, as a finger delivers them; in one go a handler's coroutine would never start. */
    private fun swipe(finish: Boolean) {
        val dispatcher = compose.activity.onBackPressedDispatcher
        fun send(event: () -> Unit) {
            compose.runOnUiThread(event)
            compose.waitForIdle()
        }
        send { dispatcher.dispatchOnBackStarted(BackEventCompat(0f, 900f, 0f, BackEventCompat.EDGE_LEFT)) }
        for (step in 1..5) {
            send { dispatcher.dispatchOnBackProgressed(BackEventCompat(step * 60f, 900f, step * 0.15f, BackEventCompat.EDGE_LEFT)) }
        }
        send { if (finish) dispatcher.onBackPressed() else dispatcher.dispatchOnBackCancelled() }
    }

    @Test
    fun backSwipeClosesTheDetailBeforeItLeavesTheList() {
        show()
        compose.onNodeWithText("10305-1").assertExists()
        swipe(finish = false)
        assertEquals("a cancelled swipe keeps the detail", "10305-1" to 0, open to left)
        swipe(finish = true)
        assertEquals("a finished swipe closes the detail", null to 0, open to left)
        InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
        compose.waitForIdle()
        assertEquals("then back leaves the list", 1, left)
    }
}
