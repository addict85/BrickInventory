package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performSemanticsAction
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.app.testing.Examples
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.collection.ui.screens.GalleryAndDetailRoute
import ch.brickinventoryapp.collection.ui.screens.GalleryRoute
import ch.brickinventoryapp.collection.ui.screens.SetDetailRoute
import ch.brickinventoryapp.collection.ui.screens.WantedRoute
import ch.brickinventoryapp.finances.ui.FinanceTarget
import ch.brickinventoryapp.finances.ui.screens.FinanceRoute
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.listAndDetail
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.ui.testing.driveUntil
import ch.brickinventoryapp.uistate.loading
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.RoborazziTaskType
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.After
import org.junit.Before
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

/**
 * The store listing's screenshots (PLAYSTORE.md, „Screenshots“): the sample world on phone, 7" and 10"
 * tablet, once per store language, written to Android-App/playstore/<listing>/<device>/ next to the texts in
 * playstore/listing/<listing>/. Only on request, so CI's reference photos stay as they are:
 * `./gradlew :app:testDebugUnitTest --tests '*PlayStorePhotoTest' -Pplaystore=true`.
 *
 * Counter-check (seen): without -Pplaystore=true every test is skipped and playstore/ stays unchanged.
 */
@OptIn(ExperimentalRoborazziApi::class)
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PlayStorePhotoTest(private val listing: String, private val language: String) {

    companion object {
        /**
         * Store listing → app language. The app is Swiss: French and Italian show Swiss amounts, English
         * the app's own English form (en-GB), whatever country the listing is named after.
         */
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}")
        fun listings(): List<Array<Any>> = listOf(
            arrayOf("de-CH", PhotoStudio.GERMAN),
            arrayOf("en-US", PhotoStudio.ENGLISH),
            arrayOf("fr-FR", PhotoStudio.FRENCH),
            arrayOf("it-IT", PhotoStudio.ITALIAN),
        )

        const val PHONE = "store-phone"
        const val TABLET_7 = "store-tablet7"
        const val TABLET_10 = "store-tablet10"

        /** Pixels the set detail scrolls before its photo: about the height of the set's image card. */
        const val DETAIL_SCROLL = 760f
    }

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = Examples.World(ContextTexts(ctx))
    private val studio = PhotoStudio(compose) { name, ready, condition ->
        driveUntil(name, requests = { world.paths.requests.size }, condition = condition, ready = ready)
    }
    private val images = SampleImages.loader(ctx)
    private val before = Locale.getDefault()

    /** The language before loading too: the sample ViewModels form some sentences while they load. */
    @Before
    fun language() {
        RuntimeEnvironment.setQualifiers(language)
        Locale.setDefault(Locale.forLanguageTag(language.replace("-r", "-")))
    }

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
            bottomNavItems = tabTheBar(),
            snackbarHostState = remember { SnackbarHostState() },
            onTabTapped = {}
        ) {
            NavHost(nav, startDestination = start) {
                composable<CollectionTarget.Gallery> { Box { content() } }
                composable<FinanceTarget.Finance> { Box { content() } }
                composable<CollectionTarget.Wanted> { Box { content() } }
            }
        }
    }

    private fun take(
        file: String,
        device: String,
        dark: Boolean = false,
        ready: () -> Boolean,
        condition: () -> Any?,
        /** Brings the part worth showing into view before the photo. */
        arrange: () -> Unit = {},
                     content: @Composable () -> Unit
    ) {
        assumeTrue("only with -Pplaystore=true", System.getProperty("playstore") == "true")
        studio.show(file, dark = dark, device = device, language = language, ready = ready, condition = condition, content = content)
        arrange()
        studio.pause()
        compose.onRoot().captureRoboImage(
            "../playstore/$listing/${device.removePrefix("store-")}/$file.png",
            roborazziOptions = RoborazziOptions(taskType = RoborazziTaskType.Record)
        )
    }

    private fun collection(device: String, file: String, dark: Boolean = false) {
        val vm = world.gallery().also { it.loadSets() }
        val entry = world.entry()
        take(
            file,
            device,
            dark,
            ready = { vm.galleryState.value.let { it.sets.isNotEmpty() && it.stats != null && !it.fetch.loading } },
            condition = { vm.galleryState.value }
        ) {
            Framed(CollectionTarget.Gallery, R.string.nav_collection) {
                // As in CollectionGraph: on a wide window the gallery with its detail pane.
                BoxWithConstraints {
                    if (listAndDetail(maxWidth.value)) {
                        GalleryAndDetailRoute(vm, entry, images, open = null, onSetClick = {}, onScanBarcode = {}) {}
                    } else {
                        GalleryRoute(vm = vm, entryVm = entry, imageLoader = images, onScanBarcode = {}, onSetClick = {})
                    }
                }
            }
        }
    }

    private fun finances(device: String, file: String, dark: Boolean = false) {
        val vm = world.finances()
        take(
            file,
            device,
            dark,
            ready = { vm.financeState.value.let { it.valuation != null && it.figsValuation != null } },
            condition = { vm.financeState.value }
        ) {
            Framed(FinanceTarget.Finance, R.string.nav_finance) { FinanceRoute(vm = vm, imageLoader = images) }
        }
    }

    private fun wanted(device: String, file: String) {
        val vm = world.wantedList()
        take(file, device, ready = { vm.wantedState.value.wantedItem.isNotEmpty() }, condition = { vm.wantedState.value }) {
            Framed(CollectionTarget.Wanted, R.string.nav_wanted) {
                WantedRoute(
                    vm = vm,
                    imageLoader = images,
                    sideBySide = device != PHONE,
                    onScan = {},
                    onOpenSingle = { _, _ -> },
                    addresses = NetworkAddressRules
                )
            }
        }
    }

    /** A set with market value, purchase price and price history: what the app knows beyond a list. */
    private fun setDetail(device: String, file: String, dark: Boolean = false) {
        val vm = world.setDetail()
        take(
            file,
            device,
            dark,
            ready = {
                vm.setDetailState.value.let { s ->
                    s.setDetail != null && s.setPrice != null && s.priceHistory != null &&
                        !s.detailFetch.loading && !s.priceFetch.loading && !s.historyFetch.loading
                }
            },
            condition = { vm.setDetailState.value },
            // Values and price history are the point of this photo: they start at the top.
            arrange = {
                compose.onNode(hasScrollAction()).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, DETAIL_SCROLL) }
                compose.waitForIdle()
            },
        ) {
            SetDetailRoute(
                setNumber = Examples.SET,
                vm = vm,
                serverUrl = "",
                imageLoader = images,
                onBack = {},
                onDelete = {},
                addresses = NetworkAddressRules
            )
        }
    }

    @Test fun phoneCollection() = collection(PHONE, "1-collection")

    @Test fun phoneFinances() = finances(PHONE, "2-finances")

    @Test fun phoneWanted() = wanted(PHONE, "3-wanted")

    @Test fun phoneCollectionDark() = collection(PHONE, "4-collection-dark", dark = true)

    @Test fun phoneFinancesDark() = finances(PHONE, "5-finances-dark", dark = true)

    @Test fun phoneSetDetailDark() = setDetail(PHONE, "6-set-detail-dark", dark = true)

    @Test fun tablet7Collection() = collection(TABLET_7, "1-collection")

    @Test fun tablet7Finances() = finances(TABLET_7, "2-finances")

    @Test fun tablet7Wanted() = wanted(TABLET_7, "3-wanted")

    @Test fun tablet10Collection() = collection(TABLET_10, "1-collection")

    @Test fun tablet10Finances() = finances(TABLET_10, "2-finances")

    @Test fun tablet10CollectionDark() = collection(TABLET_10, "3-collection-dark", dark = true)

}
