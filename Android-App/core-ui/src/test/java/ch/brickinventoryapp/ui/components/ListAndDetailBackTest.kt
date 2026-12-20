package ch.brickinventoryapp.ui.components

import androidx.activity.BackEventCompat
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * On a wide window back closes the open detail pane first and only then leaves the list,
 * like on the phone, where the detail is a page of its own.
 *
 * Counter-checks:
 *   back handler removed from ListAndDetail (Robolectric locally, measured red with the former BackHandler)
 *     → red „the first back closes the detail“ (the screen's own handler took it)
 *   onCloseDetail called when the swipe starts instead of after its last event (PredictiveBackHandler; as a patch,
 *     not yet run) → red „a cancelled swipe keeps the detail“
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w1000dp-h700dp-land")
class ListAndDetailBackTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun `back closes the detail pane before it leaves the list`() {
        var left = 0
        var shown by mutableStateOf<String?>(null)
        compose.setContent {
            BrickInventoryManagerTheme {
                // What lies below: the navigation that would leave the list.
                BackHandler { left++ }
                var open by rememberSaveable { mutableStateOf<String?>("10305-1") }
                shown = open
                val current = open
                if (current != null) {
                    ListAndDetail(onCloseDetail = { open = null }, list = { Text("Liste") }, detail = { Text(current) })
                } else {
                    Text("Liste")
                }
            }
        }
        compose.waitForIdle()
        back()
        assertEquals("the first back closes the detail", null to 0, shown to left)
        back()
        assertEquals("the second back leaves the list", 1, left)
    }

    @Test
    fun `a cancelled back swipe keeps the detail, a finished one closes it`() {
        var shown by mutableStateOf<String?>(null)
        compose.setContent {
            BrickInventoryManagerTheme {
                var open by rememberSaveable { mutableStateOf<String?>("10305-1") }
                shown = open
                val current = open
                if (current != null) ListAndDetail(onCloseDetail = { open = null }, list = { Text("Liste") }, detail = { Text(current) })
            }
        }
        compose.waitForIdle()
        swipe(finish = false)
        assertEquals("a cancelled swipe keeps the detail", "10305-1", shown)
        swipe(finish = true)
        assertEquals("a finished swipe closes the detail", null, shown)
    }

    /** Started, progressed, then committed or cancelled, one event per frame as a finger delivers them. */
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

    private fun back() {
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
    }
}
