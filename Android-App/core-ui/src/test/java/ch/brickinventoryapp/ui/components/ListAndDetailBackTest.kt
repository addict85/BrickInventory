package ch.brickinventoryapp.ui.components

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
 * Counter-check (Robolectric locally, measured red): BackHandler removed from ListAndDetail
 *   → red „the first back closes the detail“ (the screen's own handler took it).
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

    private fun back() {
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
    }
}
