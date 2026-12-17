package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ViewInAr
import androidx.compose.material3.Icon
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.Density
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.ListAndDetail
import ch.brickinventoryapp.ui.components.Tab
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * The switcher Sets | Parts | Minifigures: on a phone at 200 % (bottom bar, switcher below the app bar) it yields
 * with the app bar when the list scrolls, and next to a detail it stands in the list's column instead of across both.
 *
 * Counter-checks (seen red):
 *   A  SwitcherAbove without withBarCollapse on narrow windows → red “scrolled, the switcher has yielded”
 *      (until 17.12.2026 a phone at 200 % had the side bar; since then the top bar's withBarCollapse carries it)
 *   B  ListAndDetail without the header in its list column (and without claiming it)
 *      → red “the switcher ends before the detail”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class CollectionSwitcherTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    private fun show(font: Float, content: @Composable () -> Unit) {
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, font)) {
                BrickInventoryManagerTheme {
                    val nav = rememberNavController()
                    val tab = remember { listOf(Tab(CollectionTarget.Gallery, { Icon(Icons.Default.ViewInAr, null) }, "Sammlung")) }
                    MainScaffold("Sammlung", nav, tab, remember { SnackbarHostState() }, onTabTapped = {}) {
                        NavHost(nav, startDestination = CollectionTarget.Gallery) { composable<CollectionTarget.Gallery> { content() } }
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `on a phone at 200 percent the switcher yields with the app bar`() {
        show(font = 2f) {
            LazyColumn(Modifier.testTag("list")) { items(60) { Text("Set $it") } }
        }
        val parts = ctx.getString(R.string.nav_parts)
        compose.onNodeWithText(parts).assertIsDisplayed()
        repeat(3) { compose.onNodeWithTag("list").performTouchInput { swipeUp() } }
        compose.waitForIdle()
        compose.onNodeWithText(parts).assertIsNotDisplayed()
    }

    @Test
    fun `next to a detail the switcher stands in the list's column`() {
        RuntimeEnvironment.setQualifiers("de-rCH-w1280dp-h800dp-land-xhdpi")
        show(font = 1f) {
            ListAndDetail(list = { Text("Liste") }, detail = { Text("Detail", Modifier.testTag("detail")) })
        }
        val switcher = compose.onNodeWithText(ctx.getString(R.string.nav_minifigs)).fetchSemanticsNode().boundsInRoot
        val detail = compose.onNodeWithTag("detail").fetchSemanticsNode().boundsInRoot
        assertTrue("the switcher ends before the detail (${switcher.right} > ${detail.left})", switcher.right <= detail.left)
    }
}
