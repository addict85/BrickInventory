package ch.brickinventoryapp.app

import android.view.KeyEvent
import androidx.activity.BackEventCompat
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedDispatcher
import androidx.activity.OnBackPressedDispatcherOwner
import androidx.activity.compose.BackHandler
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigationevent.compose.LocalNavigationEventDispatcherOwner
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import ch.brickinventoryapp.ui.components.ListAndDetail
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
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
 *
 * The same gesture on the other kinds of destination: a page of the NavHost (every detail: set, part, figure,
 * wishlist item, catalog, purchases, subpages) with the app's transitions, and a sheet (filters, voucher form,
 * catalog year and theme, a set's item). Mid-swipe the page below already shows (the preview), a cancelled
 * swipe keeps the page, a finished one leaves it.
 * Counter-checks (planned, verify in test phase on a device):
 *   A  AppTransitions.popExit without its seek (NavHost with popExitTransition = { ExitTransition.None })
 *      → red “mid-swipe the page below shows”
 *   B  the sheet's onDismissRequest called on onBackStarted → red “a cancelled swipe keeps the sheet”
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

    @Test
    fun backSwipeOnAPagePreviewsTheOneBelowAndLeavesIt() {
        lateinit var nav: NavHostController
        compose.setContent {
            BrickInventoryManagerTheme {
                Surface {
                    nav = rememberNavController()
                    NavHost(
                        nav,
                        startDestination = "list",
                        enterTransition = AppTransitions.enter,
                        exitTransition = AppTransitions.exit,
                        popEnterTransition = AppTransitions.popEnter,
                        popExitTransition = AppTransitions.popExit,
                    ) {
                        composable("list") { Text("Liste") }
                        composable("detail") { Text("Detail") }
                    }
                }
            }
        }
        compose.runOnUiThread { nav.navigate("detail") }
        compose.waitForIdle()
        val dispatcher = compose.activity.onBackPressedDispatcher
        compose.runOnUiThread { dispatcher.dispatchOnBackStarted(BackEventCompat(0f, 900f, 0f, BackEventCompat.EDGE_LEFT)) }
        compose.waitForIdle()
        compose.runOnUiThread { dispatcher.dispatchOnBackProgressed(BackEventCompat(300f, 900f, 0.5f, BackEventCompat.EDGE_LEFT)) }
        compose.waitForIdle()
        compose.onNodeWithText("Liste").assertExists("mid-swipe the page below shows")
        compose.runOnUiThread { dispatcher.dispatchOnBackCancelled() }
        compose.waitForIdle()
        assertEquals("a cancelled swipe keeps the page", "detail", nav.currentDestination?.route)
        swipeOn(dispatcher, finish = true)
        assertEquals("a finished swipe leaves the page", "list", nav.currentDestination?.route)
    }

    @OptIn(ExperimentalMaterial3Api::class)
    @Test
    fun backSwipeOnASheetKeepsItWhenCancelledAndClosesItWhenFinished() {
        var sheet by mutableStateOf(true)
        var sheetBack: OnBackPressedDispatcher? = null
        compose.setContent {
            BrickInventoryManagerTheme {
                Surface {
                    Text("Liste")
                    if (sheet) {
                        ModalBottomSheet(onDismissRequest = { sheet = false }) {
                            // The sheet is a window of its own (a ComponentDialog): the system hands the gesture to
                            // its dispatcher, not the activity's, and the sheet's handler is registered there.
                            sheetBack = (LocalNavigationEventDispatcherOwner.current as? OnBackPressedDispatcherOwner)
                                ?.onBackPressedDispatcher
                            Text("Filter")
                        }
                    }
                }
            }
        }
        compose.waitForIdle()
        val dispatcher = checkNotNull(sheetBack) { "the sheet's window has a back dispatcher" }
        assertNotSame("the sheet's dispatcher is not the activity's", compose.activity.onBackPressedDispatcher, dispatcher)
        swipeOn(dispatcher, finish = false)
        assertEquals("a cancelled swipe keeps the sheet", true, sheet)
        swipeOn(dispatcher, finish = true)
        assertEquals("a finished swipe closes the sheet", false, sheet)
    }

    /** As [swipe], on [dispatcher]. */
    private fun swipeOn(dispatcher: OnBackPressedDispatcher, finish: Boolean) {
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
}
