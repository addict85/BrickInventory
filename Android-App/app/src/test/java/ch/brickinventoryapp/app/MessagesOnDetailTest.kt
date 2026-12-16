package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ViewInAr
import androidx.compose.material3.Icon
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.catalog.ui.screens.CatalogDetailActions
import ch.brickinventoryapp.catalog.ui.screens.CatalogDetailScreen
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.ui.components.LocalMessages
import ch.brickinventoryapp.ui.components.Tab
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A message on the app's host (AppNavigation, fed by the ViewModels' MessageChannel) shows on a detail page with
 * a scaffold of its own, and a detail inside the tab scaffold (tablet) shows it once, not twice.
 *
 * Counter-checks (seen red):
 *   A  CatalogDetailScreen back to `remember { SnackbarHostState() }` → red “the detail page shows the message”
 *   B  MessageHost without the LocalShownMessages check → red “next to the list the message stands once”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp")
class MessagesOnDetailTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val text = "Zur Merkliste hinzugefügt"

    @Composable
    private fun Detail() = CatalogDetailScreen(
        setNumber = "10305-1",
        loaded = Load.Failure(ErrorClass.SERVER, Message.Text("Server antwortet mit 503")),
        imageLoader = SampleImages.loader(ctx),
        serverUrl = "",
        actions = object : CatalogDetailActions {},
        addresses = NetworkAddressRules,
    )

    private fun showWithMessage(host: SnackbarHostState, content: @Composable () -> Unit) {
        compose.setContent {
            BrickInventoryManagerTheme {
                CompositionLocalProvider(LocalMessages provides host) { content() }
                LaunchedEffect(Unit) { host.showSnackbar(text, duration = SnackbarDuration.Indefinite) }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `the detail page shows the message of the app's host`() {
        showWithMessage(SnackbarHostState()) { Detail() }
        compose.onNodeWithText(text).assertIsDisplayed()
    }

    @Test
    fun `next to the list the message stands once`() {
        val host = SnackbarHostState()
        showWithMessage(host) {
            val nav = rememberNavController()
            val tab = remember { listOf(Tab(CollectionTarget.Gallery, { Icon(Icons.Default.ViewInAr, null) }, "Katalog")) }
            MainScaffold("Katalog", nav, tab, host, onTabTapped = {}) {
                NavHost(nav, startDestination = CollectionTarget.Gallery) { composable<CollectionTarget.Gallery> { Detail() } }
            }
        }
        assertEquals("next to the list the message stands once", 1, compose.onAllNodesWithText(text).fetchSemanticsNodes().size)
    }
}
