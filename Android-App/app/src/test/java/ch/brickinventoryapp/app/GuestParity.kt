package ch.brickinventoryapp.app

import android.content.Context
import android.graphics.Bitmap
import android.os.Looper
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.MenuBook
import androidx.compose.material.icons.automirrored.filled.ShowChart
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.ViewInAr
import androidx.compose.material3.Icon
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.onRoot
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.app.nav.AppTarget
import ch.brickinventoryapp.app.testing.Examples
import ch.brickinventoryapp.catalog.ui.CatalogTarget
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.collection.ui.screens.GalleryAndDetailRoute
import ch.brickinventoryapp.collection.ui.screens.GalleryRoute
import ch.brickinventoryapp.collection.ui.screens.SetDetailRoute
import ch.brickinventoryapp.collection.ui.screens.WantedRoute
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.dataremote.testing.ShareTls
import ch.brickinventoryapp.datashare.testing.testShares
import ch.brickinventoryapp.finances.ui.FinanceTarget
import ch.brickinventoryapp.finances.ui.screens.FinanceRoute
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.parts.ui.PartsTarget
import ch.brickinventoryapp.parts.ui.screens.MinifigsRoute
import ch.brickinventoryapp.parts.ui.screens.PartsRoute
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.GuestOpen
import ch.brickinventoryapp.share.ui.screens.GuestDetailsEnv
import ch.brickinventoryapp.share.ui.screens.GuestEnv
import ch.brickinventoryapp.share.ui.screens.ShareAreaRoute
import ch.brickinventoryapp.share.ui.screens.ShareScreen
import ch.brickinventoryapp.share.ui.screens.SharedSetRoute
import ch.brickinventoryapp.share.ui.viewmodel.ShareViewModel
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.components.Tab
import ch.brickinventoryapp.ui.listAndDetail
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.robolectric.Shadows.shadowOf
import java.io.File
import java.util.Locale

/** The areas both apps show of one collection; the owner's in his tab frame, the guest's in the share's. */
internal enum class ParityArea(val view: SharedView, val title: Int, val ready: List<String>) {
    SETS(SharedView.SETS, R.string.nav_collection, listOf("Millennium Falcon", "Baumhaus", "Exemplare")),
    PARTS(SharedView.PARTS, R.string.nav_parts, listOf("Stein 2 x 4", "Platte rund 1 x 1", "Teilesorten")),
    MINIFIGS(SharedView.MINIFIGS, R.string.nav_minifigs, listOf("Han Solo", "Lion Knight", "Minifigurensorten")),
    WANTED(SharedView.WANTED, R.string.nav_wanted, listOf("Lion Knights' Castle", "Lamborghini")),
    FINANCES(SharedView.FINANCES, R.string.nav_finance, listOf("Baumhaus", "Lion Knight", "Plate Round")),
    SET_DETAIL(SharedView.SETS, R.string.nav_collection, listOf("Preisvergleich", "Bauanleitung", "Setnummer", "Tief")),
}

/**
 * One collection drawn twice from its server answers (ParityRecords): through the owner's ViewModels and screens,
 * and through the guest's repository (TLS, as the app talks to a share's server), ViewModel and screens. [frame]
 * and [area] give the read texts of each side in the order the screen lays them out.
 */
internal class GuestParity(private val compose: ComposeContentTestRule) : AutoCloseable {
    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val images = SampleImages.loader(ctx)
    private val world = Examples.World(ContextTexts(ctx), ParityRecords.OWNER)
    private val guestServer = PathServer(*ParityRecords.GUEST, tls = ShareTls.serverSockets())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val before = Locale.getDefault()
    private var side by mutableStateOf<Side?>(null)

    enum class Side { OWNER, GUEST }

    init {
        Locale.setDefault(Locale.forLanguageTag("de-CH"))
    }

    fun text(id: Int, vararg args: Any): String = ctx.getString(id, *args)

    /** What one side shows: the frame's texts (title, bars, banner) and the area's, each in screen order. */
    class Seen(val frame: List<String>, val area: List<String>)

    fun show(area: ParityArea, shots: String? = null): Pair<Seen, Seen> {
        val host = "localhost:${guestServer.server.port}"
        val (repo, content) = testShares(ctx, scope)
        val id = runBlocking {
            repo.requestCode(host, null, ParityRecords.LINK)
            (repo.confirm(host, null, ParityRecords.LINK, "12345678") as ShareResult.Ok).value.id
        }
        val guest = ShareViewModel(repo, content, SavedStateHandle(mapOf("id" to id)))
        val env = GuestEnv("https://$host", images, CurrencyCode.CHF, showPrices = true)
        val details = GuestDetailsEnv(NoPages, NetworkAddressRules) { _, _ -> }
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                when (side) {
                    Side.OWNER -> Owner(area)
                    Side.GUEST -> Guest(area, guest, env, details)
                    null -> Unit
                }
            }
        }
        val owner = seen(Side.OWNER, area, shots)
        val guestSeen = seen(Side.GUEST, area, shots)
        return owner to guestSeen
    }

    private fun seen(which: Side, area: ParityArea, shots: String?): Seen {
        side = which
        wait("$which ${area.name}") { area.ready.all { t -> texts(root()).any { it.contains(t) } } }
        shots?.let { save("${which.name.lowercase()}-$it") }
        val root = root()
        val inArea = root.find { it.config.getOrNull(SemanticsProperties.TestTag) == AREA }
        return Seen(texts(root, skip = inArea), inArea?.let { texts(it) }.orEmpty())
    }

    private fun root(): SemanticsNode = compose.onRoot(useUnmergedTree = true).fetchSemanticsNode()

    /** Drives both servers until [ready]: the owner's answers on the main looper, the guest's over the network. */
    private fun wait(name: String, ready: () -> Boolean) {
        val end = System.nanoTime() + WAIT_NANOS
        var last: Throwable? = null
        while (System.nanoTime() < end) {
            // Forward on the looper's own clock too: the ViewModels' pauses (search, debounce) wait on it.
            shadowOf(Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(SETTLE_MS))
            val done = try {
                ready()
            } catch (e: IllegalStateException) {
                last = e
                false
            }
            if (done) {
                repeat(SETTLE) {
                    Thread.sleep(SETTLE_MS)
                    shadowOf(Looper.getMainLooper()).idle()
                }
                compose.waitForIdle()
                return
            }
            Thread.sleep(SETTLE_MS)
        }
        throw AssertionError(
            "$name not ready: ${runCatching { texts(root()) }}; owner ${world.paths.requests}; guest ${guestServer.requests}",
            last
        )
    }

    /** The guest's frame (ShareScreen) and area (ShareAreaRoute), the set detail as its page or pane. */
    @Composable
    private fun Guest(area: ParityArea, vm: ShareViewModel, env: GuestEnv, details: GuestDetailsEnv) {
        if (area == ParityArea.SET_DETAIL) {
            Box(Modifier.fillMaxSize().testTag(AREA)) { SharedSetRoute(vm.setDetail(SET), env, NetworkAddressRules, { _, _ -> }) {} }
            return
        }
        val state by vm.state.collectAsStateWithLifecycle()
        androidx.compose.runtime.LaunchedEffect(state.views) { if (area.view in state.views) vm.select(area.view) }
        ShareScreen(state, vm::select, vm::open, onRemove = {}) { view ->
            Box(Modifier.fillMaxSize().testTag(AREA)) { ShareAreaRoute(vm, view, env, details) }
        }
    }

    /** The owner's tab frame (MainScaffold with his five destinations) around the area's route. */
    @Composable
    private fun Owner(area: ParityArea) {
        if (area == ParityArea.SET_DETAIL) {
            val vm = remember { world.setDetail() }
            Box(Modifier.fillMaxSize().testTag(AREA)) {
                SetDetailRoute(SET, vm, serverUrl = "", imageLoader = images, onBack = {}, onDelete = {}, addresses = NetworkAddressRules)
            }
            return
        }
        val nav = rememberNavController()
        val snackbar = remember { SnackbarHostState() }
        val tabs = listOf(
            Tab(CollectionTarget.Gallery, { Icon(Icons.Default.ViewInAr, null) }, text(R.string.nav_collection)),
            Tab(FinanceTarget.Finance, { Icon(Icons.AutoMirrored.Filled.ShowChart, null) }, text(R.string.nav_finance)),
            Tab(CatalogTarget.Catalog, { Icon(Icons.AutoMirrored.Filled.MenuBook, null) }, text(R.string.nav_catalog)),
            Tab(CollectionTarget.Wanted, { Icon(Icons.Default.Bookmark, null) }, text(R.string.nav_wanted_short)),
            Tab(AppTarget.More, { Icon(Icons.Default.MoreHoriz, null) }, text(R.string.nav_more)),
        )
        val start: Any = when (area) {
            ParityArea.SETS, ParityArea.SET_DETAIL -> CollectionTarget.Gallery
            ParityArea.PARTS -> PartsTarget.Parts
            ParityArea.MINIFIGS -> PartsTarget.Minifigs
            ParityArea.WANTED -> CollectionTarget.Wanted
            ParityArea.FINANCES -> FinanceTarget.Finance
        }
        val frame: @Composable (@Composable () -> Unit) -> Unit = { content ->
            MainScaffold(text(area.title), nav, tabs, snackbar, onTabTapped = {}) {
                Box(Modifier.fillMaxSize().testTag(AREA)) { content() }
            }
        }
        NavHost(nav, startDestination = start) {
            composable<CollectionTarget.Gallery> {
                val gallery = remember { world.gallery().also { it.loadSets() } }
                val entry = remember { world.entry() }
                frame {
                    androidx.compose.foundation.layout.BoxWithConstraints {
                        if (listAndDetail(maxWidth.value)) {
                            GalleryAndDetailRoute(gallery, entry, images, open = null, onSetClick = {}, onScanBarcode = {}) {}
                        } else {
                            GalleryRoute(gallery, entry, images, onScanBarcode = {}, onSetClick = {})
                        }
                    }
                }
            }
            composable<PartsTarget.Parts> {
                val parts = remember { world.parts().also { it.loadParts() } }
                frame { PartsRoute(parts, images) }
            }
            composable<PartsTarget.Minifigs> {
                val figs = remember { world.figures().also { it.loadMinifigs() } }
                frame { MinifigsRoute(figs, images) }
            }
            composable<CollectionTarget.Wanted> {
                val wanted = remember { world.wantedList().also { it.loadWanted() } }
                frame {
                    androidx.compose.foundation.layout.BoxWithConstraints {
                        WantedRoute(
                            wanted,
                            images,
                            onScan = {},
                            onOpenSingle = { _, _ -> },
                            sideBySide = listAndDetail(maxWidth.value),
                            addresses = NetworkAddressRules
                        )
                    }
                }
            }
            composable<FinanceTarget.Finance> {
                val finances = remember { world.finances() }
                frame { FinanceRoute(finances, images) }
            }
            composable<CatalogTarget.Catalog> {}
            composable<AppTarget.More> {}
        }
    }

    /** The owner's frame without the destinations a share has not. */
    fun ownerFrame(frame: List<String>): List<String> = frame - setOf(text(R.string.nav_catalog), text(R.string.nav_more))

    /** The guest's frame without its banner, the one thing that tells it from the owner's. */
    fun guestFrame(frame: List<String>): List<String> {
        val banner = text(R.string.share_banner, "Anna")
        return frame.filterNot { it.startsWith(banner) || it == text(R.string.share_end_here) || it == text(R.string.share_end_short) }
    }

    /**
     * The owner's area without what records or changes (add, scan, quantity buttons, edit prices, upload, delete),
     * his storage row, his price alert and the way to his build list, which belong to his account.
     */
    fun ownerArea(area: List<String>): List<String> {
        val writes = setOf(
            R.string.gallery_scan_barcode, R.string.gallery_add_set, R.string.parts_add, R.string.minifigs_add,
            R.string.wanted_add_title, R.string.cd_qty_increase, R.string.cd_qty_decrease, R.string.detail_edit_prices,
            R.string.instr_upload, R.string.detail_storage, R.string.detail_storage_none,
            R.string.detail_contents, R.string.detail_show_contents,
        ).map { text(it) }.toSet() + text(R.string.cd_set_delete, "Millennium Falcon") +
            text(R.string.set_detail_menu_cd, "Millennium Falcon")
        val alertFrom = area.indexOf(text(R.string.detail_alert))
        val alertTo = area.indexOf(text(R.string.detail_alert_hint))
        val withoutAlert = if (alertFrom >= 0 && alertTo > alertFrom) area.subList(0, alertFrom) + area.subList(alertTo + 1, area.size) else area
        // The storage field's empty value stands right after its label.
        val storage = withoutAlert.indexOf(text(R.string.detail_storage))
        val withoutStorage = if (storage >= 0 && withoutAlert.getOrNull(storage + 1) == "") withoutAlert.filterIndexed { i, _ -> i != storage + 1 } else withoutAlert
        return withoutStorage.filterNot { it in writes }
    }

    /** The guest's area; his quantity is the owner's stepper as a value („×1“ for the stepper's „1“). */
    fun guestArea(area: List<String>): List<String> = area.map { if (it.startsWith("×")) it.removePrefix("×") else it }

    /** Drives both sides until [ready] holds for the texts on screen. */
    fun waitFor(name: String, ready: (List<String>) -> Boolean) = wait(name) { ready(texts(root())) }

    /** A picture of the screen as it stands, where PARITY_SHOTS names a folder. */
    fun shot(name: String) = save(name)

    private fun save(name: String) {
        val dir = System.getenv("PARITY_SHOTS") ?: return
        val bitmap = compose.onRoot().captureToImage().asAndroidBitmap()
        File(dir).mkdirs()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    override fun close() {
        Locale.setDefault(before)
        world.close()
        guestServer.server.shutdown()
        scope.cancel()
    }

    /** The guest's phone pages are not under test here: the panes and sheets are. */
    private object NoPages : GuestOpen {
        override fun set(setNumber: String) = Unit
        override fun wanted(setNumber: String, condition: String) = Unit
        override fun manual(number: String, colorId: Int?) = Unit
    }

    companion object {
        const val AREA = "parity-area"
        const val SET = "75192-1"
        private const val WAIT_NANOS = 20_000_000_000L
        private const val SETTLE = 10
        private const val SETTLE_MS = 30L
    }
}

private fun SemanticsNode.find(match: (SemanticsNode) -> Boolean): SemanticsNode? =
    if (match(this)) this else children.firstNotNullOfOrNull { it.find(match) }

/** Every text and description below [node] in layout order, without the subtree [skip]. */
internal fun texts(node: SemanticsNode, skip: SemanticsNode? = null): List<String> {
    if (skip != null && node.id == skip.id) return emptyList()
    val own = buildList {
        node.config.getOrNull(SemanticsProperties.ContentDescription)?.let { addAll(it) }
        node.config.getOrNull(SemanticsProperties.Text)?.let { t -> addAll(t.map { it.text }) }
        node.config.getOrNull(SemanticsProperties.EditableText)?.let { add(it.text) }
    }
    return own + node.children.flatMap { texts(it, skip) }
}
