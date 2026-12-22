package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.account.ui.screens.SettingsExits
import ch.brickinventoryapp.account.ui.screens.SettingsScreen
import ch.brickinventoryapp.account.ui.screens.SettingsState
import ch.brickinventoryapp.account.ui.viewmodel.SettingsActions
import ch.brickinventoryapp.app.testing.Examples
import ch.brickinventoryapp.catalog.ui.CatalogUiState
import ch.brickinventoryapp.catalog.ui.screens.CatalogScreen
import ch.brickinventoryapp.catalog.ui.viewmodel.CatalogActions
import ch.brickinventoryapp.collection.ui.screens.GalleryRoute
import ch.brickinventoryapp.collection.ui.screens.SetDetailRoute
import ch.brickinventoryapp.collection.ui.screens.WantedRoute
import ch.brickinventoryapp.collection.ui.viewmodel.EntryViewModel
import ch.brickinventoryapp.collection.ui.viewmodel.ScanLookup
import ch.brickinventoryapp.dataapi.collection.SetCreateStep
import ch.brickinventoryapp.dataapi.collection.SetCreator
import ch.brickinventoryapp.datacollection.testing.testCatalogRepository
import ch.brickinventoryapp.datacollection.testing.testSetsRepository
import ch.brickinventoryapp.finances.ui.screens.FinanceRoute
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.CatalogSetView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.parts.ui.screens.MinifigsRoute
import ch.brickinventoryapp.parts.ui.screens.PartsRoute
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.viewmodel.AppearanceActions
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.uistate.loading
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import java.lang.reflect.Proxy

/** One main page with sample data: [ready] once its data is there, [content] draws it. */
class MainScreen(val name: String, val ready: () -> Boolean, val content: @Composable () -> Unit)

/**
 * The app's main pages against the sample world, for the tests that walk all of them (overflow, TalkBack order).
 * Each page builds its ViewModel on [MainScreens.get], so a test draws one page per Compose rule.
 */
class MainScreens(private val world: Examples.World, ctx: Context) {
    private val images = SampleImages.loader(ctx)

    val names: List<String> = listOf("gallery", "set-detail", "parts", "figures", "finances", "wanted", "catalog", "more", "settings")

    operator fun get(name: String): MainScreen = when (name) {
        "gallery" -> world.gallery().also { it.loadSets() }.let { vm ->
            MainScreen(name, { vm.galleryState.value.sets.isNotEmpty() }) {
                GalleryRoute(vm = vm, entryVm = entryVm(), imageLoader = images, onScanBarcode = {}, onSetClick = {})
            }
        }
        "set-detail" -> world.setDetail().let { vm ->
            MainScreen(name, { vm.setDetailState.value.let { it.setDetail != null && !it.priceFetch.loading } }) {
                SetDetailRoute(
                    Examples.SET,
                    vm,
                    serverUrl = "",
                    imageLoader = images,
                    onBack = {},
                    onDelete = {},
                    addresses = NetworkAddressRules,
                )
            }
        }
        "parts" -> world.parts().also { it.loadParts() }.let { vm ->
            MainScreen(name, { vm.partsState.value.parts.isNotEmpty() }) { PartsRoute(vm = vm, imageLoader = images) }
        }
        "figures" -> world.figures().also { it.loadMinifigs() }.let { vm ->
            MainScreen(name, { vm.minifigsState.value.minifigs.isNotEmpty() }) { MinifigsRoute(vm = vm, imageLoader = images) }
        }
        else -> morePage(name)
    }

    private fun morePage(name: String): MainScreen = when (name) {
        "finances" -> world.finances().also { it.loadValuation() }.let { vm ->
            MainScreen(name, { vm.financeState.value.valuation != null }) { FinanceRoute(vm = vm, imageLoader = images) }
        }
        "wanted" -> world.wantedList().also { it.loadWanted() }.let { vm ->
            MainScreen(name, { vm.wantedState.value.wantedItem.isNotEmpty() }) {
                WantedRoute(vm = vm, imageLoader = images, onScan = {}, onOpenSingle = { _, _ -> }, addresses = NetworkAddressRules)
            }
        }
        else -> fixedPage(name)
    }

    /** The pages that need no loaded data. */
    private fun fixedPage(name: String): MainScreen = when (name) {
        "catalog" -> MainScreen(name, { true }) {
            val sets = (1..4).map {
                CatalogSetView(setNumber = "1030$it-1", name = "Beispielset $it", year = 2020 + it, numParts = 500 * it)
            }
            CatalogScreen(
                CatalogUiState(loadedPages = mapOf(1 to sets), total = sets.size),
                serverUrl = "",
                catalog = noOp<CatalogActions>(),
                imageLoader = images,
                onSetClick = {},
            )
        }
        "more" -> MainScreen(name, { true }) { MoreScreen(onTarget = {}, isAdmin = true, onLogout = {}) }
        "settings" -> MainScreen(name, { true }) {
            SettingsScreen(
                uiState = SettingsState(
                    AppUiState(serverUrl = "https://brick.example.org"),
                    "system",
                    Design.CLASSIC,
                    false,
                    false,
                    false,
                    false,
                ),
                actions = noOp<SettingsActions>(),
                appearance = noOp<AppearanceActions>(),
                exits = noOp<SettingsExits>(),
                scrollState = rememberScrollState(),
            )
        }
        else -> error("no main page $name")
    }

    private fun entryVm() = world.t.track(
        EntryViewModel(
            world.t.area(),
            testSetsRepository(world.t.api),
            ScanLookup(world.t.setCatalog(), testCatalogRepository(world.t.api)),
            world.t.wantedList(),
            object : SetCreator {
                override fun create(
                    setNumber: String,
                    quantity: Int,
                    purchasePrice: Money?,
                    condition: Condition?,
                    ownerUserId: Int?,
                    storage: String?,
                ): Flow<SetCreateStep> = emptyFlow()
            },
            SavedStateHandle(),
        ),
    )
}

/** An interface whose calls do nothing; only returns without a value are needed. */
inline fun <reified T> noOp(): T =
    Proxy.newProxyInstance(T::class.java.classLoader, arrayOf(T::class.java)) { _, _, _ -> null } as T
