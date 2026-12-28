package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.foundation.layout.Box
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.test.onRoot
import androidx.lifecycle.SavedStateHandle
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.app.testing.Examples
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.collection.ui.screens.GalleryRoute
import ch.brickinventoryapp.collection.ui.screens.SetDetailRoute
import ch.brickinventoryapp.finances.ui.FinanceTarget
import ch.brickinventoryapp.finances.ui.screens.FinanceRoute
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.parts.ui.PartsTarget
import ch.brickinventoryapp.parts.ui.screens.MinifigsRoute
import ch.brickinventoryapp.parts.ui.screens.PartsRoute
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.testing.driveUntil
import ch.brickinventoryapp.uistate.loading
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.RoborazziTaskType
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.After
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

/**
 * The README's pictures of the app: the main screens with the invented store world ([StoreSamples]), each
 * light, dark and at 200 % font, written to docs/screenshots/android/<screen>-<variant>.png. Only on request,
 * so CI's reference photos stay as they are: `./gradlew :app:testDebugUnitTest --tests '*DocsPhotoTest'
 * -Pdocsphotos=true`; the workflow android.yml does the same with the input `screenshots`.
 *
 * Counter-check (seen in the code path, to be confirmed in the next run): without -Pdocsphotos=true every
 * test is skipped and docs/screenshots/android/ stays unchanged.
 */
@OptIn(ExperimentalRoborazziApi::class)
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DocsPhotoTest(private val variant: String, private val dark: Boolean, private val font: Float) {

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}")
        fun variants(): List<Array<Any>> = listOf(
            arrayOf("light", false, 1f),
            arrayOf("dark", true, 1f),
            arrayOf("font200", false, 2f),
        )
    }

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = Examples.World(ContextTexts(ctx), StoreSamples.responses())
    private val studio = PhotoStudio(compose) { name, ready, condition ->
        driveUntil(name, requests = { world.paths.requests.size }, condition = condition, ready = ready)
    }
    private val images = SampleImages.loader(ctx)
    private val before = Locale.getDefault()

    @After
    fun tearDown() {
        Locale.setDefault(before)
        world.close()
    }

    /** One destination inside the app's scaffold, so the bar shows which tab it is. */
    @Composable
    private fun Framed(start: Any, title: Int, content: @Composable () -> Unit) {
        val nav = rememberNavController()
        MainScaffold(
            title = stringResource(title),
            navController = nav,
            bottomNavItems = bottomBarTabs(),
            snackbarHostState = remember { SnackbarHostState() },
            onTabTapped = {}
        ) {
            NavHost(nav, startDestination = start) {
                composable<CollectionTarget.Gallery> { Box { content() } }
                composable<FinanceTarget.Finance> { Box { content() } }
                composable<PartsTarget.Parts> { Box { content() } }
                composable<PartsTarget.Minifigs> { Box { content() } }
            }
        }
    }

    private fun take(screen: String, ready: () -> Boolean, condition: () -> Any?, content: @Composable () -> Unit) {
        assumeTrue("only with -Pdocsphotos=true", System.getProperty("docsphotos") == "true")
        studio.show(screen, dark = dark, font = font, ready = ready, condition = condition, content = content)
        studio.pause()
        compose.onRoot().captureRoboImage(
            "../../docs/screenshots/android/$screen-$variant.png",
            roborazziOptions = RoborazziOptions(taskType = RoborazziTaskType.Record)
        )
    }

    @Test
    fun collection() {
        val vm = world.gallery().also { it.loadSets() }
        val entry = world.entry()
        take(
            "1-sammlung",
            ready = { vm.galleryState.value.let { it.sets.isNotEmpty() && it.stats != null && !it.fetch.loading } },
            condition = { vm.galleryState.value },
        ) {
            Framed(CollectionTarget.Gallery, R.string.nav_collection) {
                GalleryRoute(vm = vm, entryVm = entry, imageLoader = images, onScanBarcode = {}, onSetClick = {})
            }
        }
    }

    @Test
    fun parts() {
        val vm = world.parts().also { it.loadParts() }
        take("2-teile", ready = { vm.partsState.value.parts.isNotEmpty() }, condition = { vm.partsState.value }) {
            Framed(PartsTarget.Parts, R.string.nav_parts) { PartsRoute(vm = vm, imageLoader = images) }
        }
    }

    @Test
    fun minifigures() {
        val vm = world.figures().also { it.loadMinifigs() }
        take("3-minifiguren", ready = { vm.minifigsState.value.minifigs.isNotEmpty() }, condition = { vm.minifigsState.value }) {
            Framed(PartsTarget.Minifigs, R.string.nav_minifigs) { MinifigsRoute(vm = vm, imageLoader = images) }
        }
    }

    @Test
    fun finances() {
        val vm = world.finances()
        take(
            "4-finanzen",
            ready = { vm.financeState.value.let { it.valuation != null && it.figsValuation != null } },
            condition = { vm.financeState.value },
        ) {
            Framed(FinanceTarget.Finance, R.string.nav_finance) { FinanceRoute(vm = vm, imageLoader = images) }
        }
    }

    @Test
    fun setDetail() {
        val vm = world.setDetail(SavedStateHandle(mapOf("setNumber" to StoreSamples.SET)))
        take(
            "5-set-detail",
            ready = {
                vm.setDetailState.value.let { s ->
                    s.setDetail != null && s.priceHistory != null && !s.detailFetch.loading && !s.historyFetch.loading
                }
            },
            condition = { vm.setDetailState.value },
        ) {
            SetDetailRoute(
                setNumber = StoreSamples.SET,
                vm = vm,
                serverUrl = "",
                imageLoader = images,
                onBack = {},
                onDelete = {},
                addresses = NetworkAddressRules
            )
        }
    }

    @Test
    fun more() = take("6-mehr", ready = { true }, condition = { Unit }) {
        MoreScreen(onTarget = {}, isAdmin = false, onLogout = {})
    }
}
