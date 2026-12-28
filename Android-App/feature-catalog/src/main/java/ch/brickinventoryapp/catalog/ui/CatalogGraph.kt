package ch.brickinventoryapp.catalog.ui

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.res.stringResource
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.compose.composable
import androidx.navigation.compose.navigation
import androidx.navigation.toRoute
import ch.brickinventoryapp.catalog.ui.screens.CatalogDetailActions
import ch.brickinventoryapp.catalog.ui.screens.CatalogDetailScreen
import ch.brickinventoryapp.catalog.ui.screens.CatalogRoute
import ch.brickinventoryapp.catalog.ui.viewmodel.CatalogDetailViewModel
import ch.brickinventoryapp.catalog.ui.viewmodel.CatalogViewModel
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.ListAndDetail
import ch.brickinventoryapp.ui.listAndDetail
import ch.brickinventoryapp.uishell.navigation.AreaEnvironment

/**
 * What the catalog needs from other areas: entering belongs to the gallery, the
 * destinations to the collection's watchlist. The CatalogViewModel reads and creates the
 * watchlist item itself via the cache; a watchlist ViewModel doesn't need it for that.
 */
public interface CatalogNavigation : AreaEnvironment {
    /** Add a set to the gallery; entering hangs on [entry], its check display above it. */
    @Composable
    public fun record(entry: NavBackStackEntry): (EntryRequest) -> Unit

    /** The set in the gallery. */
    public fun openSet(setNumber: String)

    /** The watchlist item above the watchlist: the snackbar runs there when it's deleted. */
    public fun openWantedItem(setNumber: String, condition: Condition)
}

/** The catalog's destinations. */
public fun NavGraphBuilder.catalogGraph(navigation: CatalogNavigation) {
    val navController = navigation.navController
    navigation<CatalogTarget.Area>(startDestination = CatalogTarget.Catalog) {
        composable<CatalogTarget.Catalog> { entry ->
            val catalog = catalogViewModel(navController, entry)
            val state by navigation.session.collectAsStateWithLifecycle()
            navigation.Tab(stringResource(R.string.nav_catalog)) {
                CatalogRoute(
                    catalog = catalog,
                    serverUrl = state.serverUrl,
                    imageLoader = navigation.images,
                    scrollMemory = navigation.scrollMemory,
                    onSetClick = { navController.navigate(CatalogTarget.CatalogDetail(it)) },
                    onAddClick = { navController.navigate(CatalogTarget.CatalogDetail(it, add = true)) },
                )
            }
        }
        composable<CatalogTarget.CatalogDetail> { backStack -> CatalogBesideDetail(navigation, backStack) }
    }
}

/**
 * On wide windows the catalog list stays to the left of the detail, as gallery, wishlist and parts do: comparing
 * sets is the catalog's common case, and each one would otherwise need a way back. A different set replaces the
 * detail instead of stacking over it.
 */
@Composable
private fun CatalogBesideDetail(navigation: CatalogNavigation, backStack: NavBackStackEntry) {
    val navController = navigation.navController
    val listBelow = remember(backStack) {
        runCatching { navController.getBackStackEntry<CatalogTarget.Catalog>() }.getOrNull()
    }
    BoxWithConstraints {
        if (listBelow == null || !listAndDetail(maxWidth.value)) {
            CatalogDetailTarget(navigation, backStack)
            return@BoxWithConstraints
        }
        val catalog = catalogViewModel(navController, backStack)
        val state by navigation.session.collectAsStateWithLifecycle()
        val open = backStack.toRoute<CatalogTarget.CatalogDetail>().setNumber
        navigation.Tab(stringResource(R.string.nav_catalog)) {
            ListAndDetail(
                onCloseDetail = { navController.popBackStack() },
                list = {
                    CatalogRoute(
                        catalog = catalog,
                        serverUrl = state.serverUrl,
                        imageLoader = navigation.images,
                        scrollMemory = navigation.scrollMemory,
                        onSetClick = { if (it != open) navController.replaceDetail(CatalogTarget.CatalogDetail(it)) },
                        onAddClick = { navController.replaceDetail(CatalogTarget.CatalogDetail(it, add = true)) },
                    )
                },
                detail = { CatalogDetailTarget(navigation, backStack) },
            )
        }
    }
}

/** The next detail takes the place of the open one; back then leads to the list, not through every set seen. */
private fun NavHostController.replaceDetail(target: CatalogTarget.CatalogDetail) =
    navigate(target) { popUpTo<CatalogTarget.CatalogDetail> { inclusive = true } }

/** The catalog detail; its own function, so the graph stays short. */
@Composable
private fun CatalogDetailTarget(navigation: CatalogNavigation, backStack: NavBackStackEntry) {
    val navController = navigation.navController
    val catalog = catalogViewModel(navController, backStack)
    val detailVm: CatalogDetailViewModel = hiltViewModel(backStack)
    val state by navigation.session.collectAsStateWithLifecycle()
    val glance by navigation.viewport.collectAsStateWithLifecycle()
    val route = backStack.toRoute<CatalogTarget.CatalogDetail>()
    val loaded by detailVm.detail.collectAsStateWithLifecycle()
    val storageUiState by navigation.storage.collectAsStateWithLifecycle()
    // Is the set already on the watchlist? Then the detail shows the item instead of "Add to watchlist".
    val wanted by detailVm.wanted.collectAsStateWithLifecycle()
    val record = navigation.record(backStack)
    CatalogDetailScreen(
        addresses = navigation.addressRules,
        setNumber = route.setNumber,
        loaded = loaded,
        imageLoader = navigation.images,
        serverUrl = state.serverUrl,
        defaultCondition = state.userDefaultCondition ?: Condition.NEW,
        householdMembers = glance.householdMembers,
        // The STOCK of storage locations, not the occupied ones: an empty
        // shelf should also be selectable when entering.
        storageLocations = storageUiState.own.map { it.name },
        locationDefault = storageUiState.default?.name ?: "",
        wanted = wanted,
        startAdding = route.add,
        actions = object : CatalogDetailActions {
            override fun retry() = detailVm.retry()
            override fun addToGallery(request: EntryRequest) {
                record(request)
                catalog.markCaptured(request.setNumber, request.quantity)
                detailVm.markCaptured(request.quantity)
            }
            override fun addWanted(request: WantedRequest) = catalog.track(request)
            override fun openInGallery(setNumber: String) = navigation.openSet(setNumber)
            override fun back() { navController.popBackStack() }
            override fun openWantedItem(setNumber: String, condition: Condition) = navigation.openWantedItem(setNumber, condition)
        },
    )
}

/** The sub-graph's ViewModel, tied to its entry. */
@Composable
private fun catalogViewModel(navController: NavHostController, entry: NavBackStackEntry): CatalogViewModel {
    val area = remember(entry) { navController.getBackStackEntry<CatalogTarget.Area>() }
    return hiltViewModel(area)
}
