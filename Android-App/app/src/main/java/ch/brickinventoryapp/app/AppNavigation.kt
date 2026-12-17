package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.MenuBook
import androidx.compose.material.icons.automirrored.filled.ShowChart
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.compose.*
import ch.brickinventoryapp.account.ui.accountGraph
import ch.brickinventoryapp.app.link.navigateTo
import ch.brickinventoryapp.app.nav.ActivityState
import ch.brickinventoryapp.app.nav.AppTarget
import ch.brickinventoryapp.app.nav.TargetEnvironment
import ch.brickinventoryapp.app.nav.moreTarget
import ch.brickinventoryapp.catalog.ui.CatalogTarget
import ch.brickinventoryapp.catalog.ui.catalogGraph
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.collection.ui.collectionGraph
import ch.brickinventoryapp.finances.ui.FinanceTarget
import ch.brickinventoryapp.finances.ui.financesGraph
import ch.brickinventoryapp.login.ui.LoginTarget
import ch.brickinventoryapp.login.ui.loginGraph
import ch.brickinventoryapp.management.ui.managementGraph
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.parts.ui.partsGraph
import ch.brickinventoryapp.resources.LocalizedLanguage
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.shareGraph
import ch.brickinventoryapp.state.ui.StartTarget
import ch.brickinventoryapp.state.ui.startTarget
import ch.brickinventoryapp.ui.components.LocalMessages
import ch.brickinventoryapp.ui.components.Tab
import ch.brickinventoryapp.ui.components.TransitionFrame
import coil3.ImageLoader

/**
 * App navigation and main scaffold: the NavHost with all routes, the dialogs that
 * stand above every screen, and the MainScaffold (TopBar/BottomBar). In the package
 * of MainActivity so that they find each other without an import.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BrickInventoryRoute(
    activity: ActivityState,
    imageLoader: coil3.ImageLoader,
    navController: NavHostController = rememberNavController(),
) {
    val vm = activity.app
    // collectAsStateWithLifecycle: collection stops when the app is in the
    // background — no unnecessary recomposition/state processing any more.
    val state by vm.state.collectAsStateWithLifecycle()
    val loginKnown by vm.loginKnown.collectAsStateWithLifecycle()
    val snackbarHostState = remember { SnackbarHostState() }
    // Only the ScrollMemory holds scroll positions: every destination creates its list state
    // itself and restores the position with ScrollPositionKeeper.

    // Snackbar from its own flow — messages thus no longer recompose the
    // whole tree via AppUiState.
    val snackbarMsg by vm.snackbar.collectAsStateWithLifecycle()
    val ctx = LocalContext.current
    LaunchedEffect(snackbarMsg) {
        snackbarMsg?.let {
            snackbarHostState.showSnackbar(it.asSet(ctx, activity.appLanguage))
            vm.clearSnackbar()
        }
    }

    // CSV stream and reloading in the foreground are triggered by ViewModels and
    // activity (CsvImportViewModel, MainActivity.onResume), not by the composition.

    val startDest = startRoute(startTarget(state.serverUrl, state.isLoggedIn, activity.addressRules))
    val root: Any = if (startDest == CollectionTarget.Gallery) CollectionTarget.Gallery else LoginTarget.Area
    // The start of the sign-in stays as long as it runs: another one would rebuild the graph
    // and end its ViewModel in the middle of the QR sign-in.
    val loginStart = remember(root) { startDest as? LoginTarget ?: LoginTarget.Setup }
    val bottomNavItems = tabTheBar()

    // A notification, app link or shortcut opens its target — here, because the NavController
    // only exists in this composition. A target that needs a sign-in waits until there is one.
    val linkTarget by vm.linkTarget.collectAsStateWithLifecycle()
    // Only once the store is read: before that no NavHost exists, and a target without a sign-in
    // (a guest share) would navigate into nothing.
    LaunchedEffect(linkTarget, startDest, loginKnown) {
        val link = linkTarget ?: return@LaunchedEffect
        if (loginKnown && (!link.needsSignIn || startDest == CollectionTarget.Gallery)) {
            navController.navigateTo(link, activity.shareLinks)
            // Acknowledge immediately, otherwise the app jumps again on the next recomposition.
            vm.linkHandled()
        }
    }

    // The common scope for element transitions (gallery → set detail); the
    // predictive back plays the same transition backwards.
    // Before the store is read every user looks signed out: a graph started on setup would be
    // rebuilt a moment later, showing setup and dropping a back stack restored after process death.
    if (!loginKnown) return
    // Every destination shows its messages on this one host, also a detail page outside the tab scaffold.
    CompositionLocalProvider(LocalMessages provides snackbarHostState) {
        TransitionFrame {
            // Subtle transitions: fade in briefly and move up a bit, back in the
            // opposite direction. The default (700 ms pure crossfade) felt sluggish.
            NavHost(
                navController,
                startDestination = root,
                enterTransition = { fadeIn(tween(TRANSITION_MS)) + slideInHorizontally(tween(TRANSITION_MS)) { it / 16 } },
                exitTransition = { fadeOut(tween(TRANSITION_MS / 2)) },
                popEnterTransition = { fadeIn(tween(TRANSITION_MS)) },
                popExitTransition = { fadeOut(tween(TRANSITION_MS / 2)) + slideOutHorizontally(tween(TRANSITION_MS)) { it / 16 } },
            ) {
                // No state passed in: the NavHost builder runs only once, a passed-in
                // value would stay the snapshot of the first frame. The destinations read themselves.
                allTargets(
                    TargetEnvironment(
                        navController,
                        imageLoader,
                        bottomNavItems,
                        snackbarHostState
                    ) { activity },
                    loginStart
                )
            }
        }
    }
}

/**
 * All destinations of the app; the NavHost and ReachableRoutesTest build the same graph.
 * Every area brings its destinations along, the app only assembles them.
 */
internal fun androidx.navigation.NavGraphBuilder.allTargets(u: TargetEnvironment, loginStart: LoginTarget = LoginTarget.Setup) {
    loginGraph(u, loginStart)
    collectionGraph(u)
    catalogGraph(u)
    partsGraph(u)
    financesGraph(u)
    accountGraph(u)
    managementGraph(u)
    shareGraph(u)
    moreTarget(u)
}

/** Where the app starts, depending on whether server and sign-in already exist. */
internal fun startRoute(target: StartTarget): Any = when (target) {
    StartTarget.SETUP -> LoginTarget.Setup
    StartTarget.LOGIN   -> LoginTarget.Login
    StartTarget.COLLECTION    -> CollectionTarget.Gallery
}

/**
 * Four inventory destinations and “More” — Material provides at most five; the rest stands grouped on “More”. Icons
 * without description: the label stands next to them, otherwise TalkBack reads twice. The wishlist holds data of its
 * own; the price comparison only opens toppreise.ch and sits as an action on set detail and scan result instead.
 */
@Composable
internal fun tabTheBar(): List<Tab> {
    val collection = stringResource(R.string.nav_collection)
    val finances = stringResource(R.string.nav_finance)
    val catalog = stringResource(R.string.nav_catalog)
    // The bar's own short form: "Liste de souhaits" would not fit beside four others on a phone.
    val wanted = stringResource(R.string.nav_wanted_short)
    val more = stringResource(R.string.nav_more)
    return remember(collection, finances, catalog, wanted, more) {
        listOf(
            Tab(CollectionTarget.Gallery, { Icon(Icons.Default.ViewInAr, null) }, collection),
            Tab(FinanceTarget.Finance, { Icon(Icons.AutoMirrored.Filled.ShowChart, null) }, finances),
            Tab(CatalogTarget.Catalog, { Icon(Icons.AutoMirrored.Filled.MenuBook, null) }, catalog),
            Tab(CollectionTarget.Wanted, { Icon(Icons.Default.Bookmark, null) }, wanted),
            Tab(AppTarget.More, { Icon(Icons.Default.MoreHoriz, null) }, more),
        )
    }
}

/**
 * The UI forms the snackbar sentence, in the app's language ([LocalizedLanguage]);
 * outside the composition, hence not via [ch.brickinventoryapp.ui.sentence]. A value
 * that is itself a message is formed first.
 */
internal fun Message.asSet(ctx: Context, appLanguage: LocalizedLanguage): String {
    val c = appLanguage.localizedContext(ctx)
    return when (this) {
        is Message.Text -> text
        is Message.Resource ->
            if (values.isEmpty()) {
                c.getString(
                    id
                )
            } else {
                c.getString(id, *values.map { w -> if (w is Message) w.asSet(ctx, appLanguage) else w }.toTypedArray())
            }
        is Message.Quantity -> c.resources.getQuantityString(
            id,
            count,
            *values.map { w -> if (w is Message) w.asSet(ctx, appLanguage) else w }.toTypedArray()
        )
    }
}

/** Duration of a page change; short enough not to hold things up. */
private const val TRANSITION_MS = 220
