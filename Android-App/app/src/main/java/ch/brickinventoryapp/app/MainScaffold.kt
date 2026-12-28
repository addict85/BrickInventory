package ch.brickinventoryapp.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.layout.Column
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavController
import androidx.navigation.NavDestination
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavDestination.Companion.hierarchy
import androidx.navigation.compose.*
import ch.brickinventoryapp.account.csv.CsvImportBanner
import ch.brickinventoryapp.account.csv.CsvImportUiState
import ch.brickinventoryapp.account.csv.CsvProgress
import ch.brickinventoryapp.account.ui.AccountTarget
import ch.brickinventoryapp.app.nav.AppTarget
import ch.brickinventoryapp.app.nav.TargetEnvironment
import ch.brickinventoryapp.catalog.ui.CatalogTarget
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.management.ui.ManagementTarget
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.parts.ui.PartsTarget
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.OutboxDecision
import ch.brickinventoryapp.ui.MIDDLE_WIDTH_DP
import ch.brickinventoryapp.ui.NavigationMode
import ch.brickinventoryapp.ui.TabTarget
import ch.brickinventoryapp.ui.components.HeldBar
import ch.brickinventoryapp.ui.components.ListHeader
import ch.brickinventoryapp.ui.components.LocalListHeader
import ch.brickinventoryapp.ui.components.LocalShownMessages
import ch.brickinventoryapp.ui.components.LocalSnackbarSpace
import ch.brickinventoryapp.ui.components.OutboxBar
import ch.brickinventoryapp.ui.components.Tab
import ch.brickinventoryapp.ui.components.TabFrame
import ch.brickinventoryapp.ui.components.TabTopBar
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.components.withBarCollapse
import ch.brickinventoryapp.ui.currentNavigationMode
import ch.brickinventoryapp.ui.forgetTab
import ch.brickinventoryapp.ui.title
import ch.brickinventoryapp.uiinventory.outbox.WaitingChangesDialog
import ch.brickinventoryapp.uiinventory.outbox.WaitingList
import ch.brickinventoryapp.uistate.OutboxNotice
import ch.brickinventoryapp.uistate.running
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlin.reflect.KClass

/** The CSV import for the bar above the content: its state, and how to cancel it from the bar. */
class CsvImportBar(val state: StateFlow<CsvImportUiState>, val onCancel: () -> Unit)

/**
 * Common scaffold of all signed-in screens: top bar with title and tab icon, bottom navigation (side bar on
 * wide windows), snackbar and the CSV import bar. It gets everything via its parameters and accesses nothing
 * from the surrounding composable.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainScaffold(
    title: String,
    navController: NavController,
    bottomNavItems: List<Tab>,
    snackbarHostState: SnackbarHostState,
    /**
     * A tab was tapped at the bottom — discard its remembered scroll position. “I come back” keeps the
     * position, “I go to this tab” starts at the top (where the manually added entries are); this can only be
     * distinguished here. Without a default value, so that an integration that forgets it does not compile.
     */
    onTabTapped: (Any) -> Unit,
    /** The running CSV import, shown on every tab as in the web app; null: no import bar. */
    csvImport: CsvImportBar? = null,
    /** Changes saved offline that still have to go to the server; 0 hides the bar. */
    pendingChanges: Int = 0,
    /** What the bar opens on a tap; null: the bar is only a notice. */
    waiting: WaitingList? = null,
    /** Gets the outbox as the lists' offline hints name it (OutboxNotice). */
    content: @Composable (OutboxNotice) -> Unit
) {
    var showWaiting by rememberSaveable { mutableStateOf(false) }
    val navBackStackEntry by navController.currentBackStackEntryAsState()
    val currentDest = navBackStackEntry?.destination
    // The app bar yields when scrolling down and comes back when scrolling back:
    // on the phone title and switcher otherwise stood permanently above the content.
    // A new destination starts with a visible bar.
    val collapse = TopAppBarDefaults.enterAlwaysScrollBehavior()
    CollapseOnEntry(collapse, currentDest?.id)

    fun isSelected(screen: Any) =
        currentDest?.hierarchy?.any { d -> d.isOneOf(targetsOf(screen)) } == true

    // Bottom bar and side bar share this path so that both treat the
    // scroll position the same.
    fun selectTab(screen: Any) {
        onTabTapped(screen)
        if (navController.currentBackStackEntry?.destination?.hasRoute<ManagementTarget.Monitoring>() == true) {
            navController.popBackStack()
        }
        navController.toTab(screen)
    }
    val toggle: (Any) -> Unit = { target ->
        onTabTapped(target)
        navController.toTab(target)
    }

    // The window's size class decides (currentNavigationMode): a tablet in split screen gets the bar at the bottom,
    // a phone held sideways the compact rail.
    // The snackbar lies above the content; its height lifts the add button above it.
    var snackbarHeight by remember { mutableIntStateOf(0) }
    val listHeader = remember { ListHeader() }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val kind = currentNavigationMode()
        val narrow = maxWidth.value < MIDDLE_WIDTH_DP
        // On wide windows the side bar stands at full height on the left, app bar
        // and content to the right of it — the same destinations as below, “More” included.
        TabFrame(kind, bottomNavItems, ::isSelected, ::selectTab) {
            Scaffold(
                modifier = Modifier.fillMaxSize().nestedScroll(collapse.nestedScrollConnection),
                topBar = {
                    Column {
                        MainTopBar(title, navController, currentDest, collapse)
                        if (kind == NavigationMode.BAR_BOTTOM && currentDest?.isOneOf(COLLECTION) == true) {
                            CollectionToggle(
                                collectionTarget(currentDest),
                                onChoice = toggle,
                                modifier = Modifier.withBarCollapse { collapse.state.collapsedFraction }
                            )
                        }
                    }
                },
                snackbarHost = { SnackbarHost(snackbarHostState, Modifier.onSizeChanged { snackbarHeight = it.height }) },
                containerColor = MaterialTheme.colorScheme.surfaceContainerLow
            ) { padding ->
                Row(Modifier.fillMaxSize().padding(padding)) {
                    Column(Modifier.weight(1f).fillMaxHeight()) {
                        // With the side bar the switcher belongs to the content: next to a detail in the list's
                        // column (ListAndDetail takes it), otherwise above it. Next to a set detail “Sets” stays selected.
                        val inCollection = currentDest?.isOneOf(COLLECTION + CollectionTarget.SetDetail::class) == true
                        val switcher = listHeader.takeIf { kind == NavigationMode.SIDEBAR && inCollection }
                        switcher?.content = { currentDest?.let { CollectionToggle(collectionTarget(it), onChoice = toggle) } }
                        SwitcherAbove(switcher, narrow) { collapse.state.collapsedFraction }
                        // A detail next to its list shows its messages on this scaffold's host, not on a second one,
                        // and takes the switcher into the list's column.
                        CompositionLocalProvider(LocalShownMessages provides snackbarHostState, LocalListHeader provides switcher) {
                            MainContent(
                                csvImport,
                                pendingChanges,
                                waiting.heldCount(),
                                with(LocalDensity.current) { snackbarHeight.toDp() },
                                waiting?.let { w -> OutboxActions({ showWaiting = true }, w.sendNow) },
                                content
                            )
                        }
                    }
                }
            }
        }
    }
    if (showWaiting && waiting != null) WaitingChangesDialog(waiting) { showWaiting = false }
}

/**
 * Plain text like every Material title: an icon in front read like a menu button
 * on “More”. Screen readers jump to the heading.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MainTopBar(title: String, navController: NavController, currentDest: NavDestination?, collapse: TopAppBarScrollBehavior) {
    // Subpages of “More” with a bottom bar carry the back arrow like the other
    // More subpages. It goes the same way as the back gesture: if both led to
    // different places, one would not know before tapping where one lands. Only without
    // a previous entry (entry from outside) does it lead to “More”.
    val moreSubpage = currentDest != null && currentDest.isOneOf(MORE) && !currentDest.hasRoute<AppTarget.More>()
    fun backFromMore() {
        if (navController.previousBackStackEntry != null && navController.popBackStack()) return
        if (!navController.popBackStack(AppTarget.More, inclusive = false)) navController.toTab(AppTarget.More)
    }
    TabTopBar(title, collapse) {
        if (moreSubpage) {
            WithTooltip(stringResource(R.string.common_back)) {
                IconButton(onClick = { backFromMore() }) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.common_back))
                }
            }
        }
    }
}

/** How many held edits the bar names; kept out of MainScaffold, which sits at detekt's complexity limit. */
private fun WaitingList?.heldCount(): Int = this?.held?.size ?: 0

/** What the outbox bar offers: the list behind it, and sending at once (null while a send runs). */
private class OutboxActions(val show: () -> Unit, val sendNow: (() -> Unit)?)

/** Outbox and CSV bars above the destination's content, and what the content learns from the scaffold. */
@Composable
private fun MainContent(
    csvImport: CsvImportBar?,
    pendingChanges: Int,
    heldChanges: Int,
    snackbarSpace: Dp,
    outboxActions: OutboxActions?,
    content: @Composable (OutboxNotice) -> Unit,
) {
    val onShowWaiting = outboxActions?.show
    val offlineHints = remember { mutableIntStateOf(0) }
    // If an offline hint is shown, it names the pending changes itself.
    if (offlineHints.intValue == 0) OutboxBar(pendingChanges, onShowWaiting, onSend = outboxActions?.sendNow)
    HeldBar(heldChanges, onShowWaiting)
    // Global CSV import bar: appears on all tabs (as in the
    // web app) as soon as an import runs — no matter where it was started.
    if (csvImport != null) {
        val state by csvImport.state.collectAsStateWithLifecycle()
        if (state.importRun.running) {
            CsvImportBanner(
                CsvProgress(
                    done = state.done,
                    total = state.total,
                    current = state.current,
                    ok = state.ok,
                    warn = state.warn,
                    err = state.err
                ),
                running = state.importRun.running,
                onCancel = csvImport.onCancel,
            )
        }
    }
    Box(Modifier.fillMaxSize()) {
        // Remembered: a hint registers per notice, and a new one on every count change would loop.
        val outbox = remember(pendingChanges, onShowWaiting != null) {
            OutboxNotice(pendingChanges, onShowWaiting) { offlineHints.intValue += it }
        }
        CompositionLocalProvider(LocalSnackbarSpace provides snackbarSpace) { content(outbox) }
    }
}

/**
 * The scaffold for a tab destination with everything that is the same in every destination (discarding the
 * scroll position, pending changes). A new destination thus cannot forget anything, because there is nothing
 * to pass on. MainScaffold itself stays for destinations that must deviate.
 */
@Composable
fun TabScaffold(
    title: String,
    environment: TargetEnvironment,
    content: @Composable (OutboxNotice) -> Unit
) {
    val vm = environment.activity.app
    val open by vm.pendingChanges.collectAsStateWithLifecycle()
    val waiting by vm.waitingChanges.collectAsStateWithLifecycle()
    val held by vm.heldChanges.collectAsStateWithLifecycle()
    val currency by remember(vm) { vm.state.map { it.currency }.distinctUntilChanged() }
        .collectAsStateWithLifecycle(CurrencyCode.DEFAULT)
    val sending by vm.sending.collectAsStateWithLifecycle()
    val csvImport = environment.activity.csvImport
    MainScaffold(
        title = title,
        navController = environment.navController,
        bottomNavItems = environment.tab,
        snackbarHostState = environment.snackbar,
        csvImport = CsvImportBar(csvImport.csvImportState) { csvImport.cancelCsvImport() },
        // Tab tapped → start at the top.
        onTabTapped = { target -> vm.scrollMemory.forgetTab(rollKey(target)) },
        pendingChanges = open,
        waiting = WaitingList(
            remember(waiting) { waiting.map { it.shown() } },
            remember(held) { held.map { it.shown() } },
            { vm.decide(OutboxDecision.Resend(it)) },
            { vm.decide(OutboxDecision.DropHeld(it)) },
            currency,
            if (sending) null else ({ vm.decide(OutboxDecision.SendNow) }),
        ) {
            vm.decide(OutboxDecision.Discard(it))
        },
        content = content
    )
}

/** The key of the remembered scroll position; destinations without a list have none of their own. */
internal fun rollKey(target: Any): String = (target as? TabTarget)?.rollKey ?: target.toString()

/** The destinations of the switcher Sets | Parts | Minifigures, in its order. */
internal val COLLECTION_TARGETS: List<Any> = listOf(CollectionTarget.Gallery, PartsTarget.Parts, PartsTarget.Minifigs)

/** Sets, parts and minifigures share ONE destination in the bar. */
private val COLLECTION: Set<KClass<out Any>> = COLLECTION_TARGETS.map { it::class }.toSet()

/** Pages with a bottom bar that are reached via “More” — there “More” stays selected. */
private val MORE: Set<KClass<out Any>> = setOf(
    AppTarget.More::class,
    PartsTarget.PartsList::class,
    CollectionTarget.Comparison::class,
    AccountTarget.Settings::class,
    ManagementTarget.Monitoring::class
)

/** The destinations at which a bar destination counts as selected. */
private fun targetsOf(screen: Any): Set<KClass<out Any>> = when (screen) {
    CollectionTarget.Gallery -> COLLECTION + CollectionTarget.SetDetail::class
    CollectionTarget.Wanted -> setOf(CollectionTarget.Wanted::class, CollectionTarget.WantedItemDetail::class)
    CatalogTarget.Catalog -> setOf(CatalogTarget.Catalog::class, CatalogTarget.CatalogDetail::class)
    AppTarget.More -> MORE
    else -> setOf(screen::class)
}

private fun NavDestination.isOneOf(targets: Set<KClass<out Any>>) = targets.any { hasRoute(it) }
