package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.material3.SnackbarHostState
import androidx.navigation.NavGraph
import androidx.navigation.NavHostController
import androidx.navigation.compose.rememberNavController
import androidx.navigation.createGraph
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.ui.AccountTarget
import ch.brickinventoryapp.app.nav.TargetEnvironment
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.management.ui.ManagementTarget
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.ui.testing.createComposeRule
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The paths between areas that do not know each other: only [TargetEnvironment] names a foreign area's route,
 * so here it shows what Back does after each jump. Signing in leaves no sign-in behind, signing out leaves no way
 * back into the app, a wishlist item opens above its wishlist, and the monitoring from „More“ stands like a tab
 * above the start.
 *
 * Counter-checks:
 *   A  loggedOut() without popUpTo(0) → red „signing in and out leave no way back“
 *   B  openWantedItem() without the wishlist below → red „a wishlist item opens above its wishlist …“
 *   C  openOfMore() opening the monitoring like any page → red „the monitoring opens like a tab above the start …“
 */
@RunWith(RobolectricTestRunner::class)
class AreaPathsTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private lateinit var nav: NavHostController
    private lateinit var environment: TargetEnvironment

    private fun startAt(target: Any) {
        compose.setContent { nav = rememberNavController() }
        compose.runOnIdle {
            environment = TargetEnvironment(nav, coil3.ImageLoader.Builder(ctx).build(), emptyList(), SnackbarHostState()) {
                error("destinations are not drawn here")
            }
            nav.graph = nav.createGraph(startDestination = target) { allTargets(environment) }
        }
    }

    /** The back stack as the simple names of its routes, oldest first. */
    private fun stack(): List<String> = compose.runOnIdle {
        nav.currentBackStack.value.filter { it.destination !is NavGraph }.mapNotNull { entry ->
            entry.destination.route?.substringBefore('/')?.substringBefore('?')?.substringAfterLast('.')
        }
    }

    private fun go(step: TargetEnvironment.() -> Unit) = compose.runOnIdle { environment.step() }

    @Test
    fun `signing in and out leave no way back`() {
        startAt(CollectionTarget.Gallery)
        go { openPriceAlerts() }
        assertEquals(listOf("Gallery", "PriceAlarms"), stack())
        go { loggedOut() }
        assertEquals(listOf("Login"), stack())
        go { openSetup() }
        assertEquals(listOf("Login", "Setup"), stack())
        go { loggedIn() }
        assertEquals("sign-in and server switch are gone", listOf("Gallery"), stack())
    }

    @Test
    fun `a wishlist item opens above its wishlist, pieces and purchases on top`() {
        startAt(CollectionTarget.Gallery)
        go { openWantedItem("10305", Condition.NEW) }
        assertEquals(listOf("Gallery", "Wanted", "WantedItemDetail"), stack())
        go { openSinglePiece(ItemKind.PART, "3001", 5, "Stein 2 × 4") }
        go { openPurchases(ItemKind.PART, "3001", 5, "Stein 2 × 4") }
        assertEquals(listOf("Gallery", "Wanted", "WantedItemDetail", "ManualItemDetail", "AcquisitionManagement"), stack())
        compose.runOnIdle { repeat(3) { nav.popBackStack() } }
        assertEquals("Back from the item lands on the wishlist", listOf("Gallery", "Wanted"), stack())
    }

    @Test
    fun `the monitoring opens like a tab above the start, the settings never twice`() {
        startAt(CollectionTarget.Gallery)
        go { openWantedItem("10305", Condition.NEW) }
        compose.runOnIdle {
            nav.openOfMore(AccountTarget.Settings)
            nav.openOfMore(AccountTarget.Settings)
        }
        assertEquals(listOf("Gallery", "Wanted", "WantedItemDetail", "Settings"), stack())
        compose.runOnIdle { nav.openOfMore(ManagementTarget.Monitoring) }
        assertEquals("Back leads to the start, not through the pages before", listOf("Gallery", "Monitoring"), stack())
    }
}
