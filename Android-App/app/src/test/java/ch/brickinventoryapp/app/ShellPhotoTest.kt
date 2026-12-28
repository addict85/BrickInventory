package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.csv.CsvImportBanner
import ch.brickinventoryapp.account.csv.CsvProgress
import ch.brickinventoryapp.app.nav.AppTarget
import ch.brickinventoryapp.app.testing.Examples
import ch.brickinventoryapp.app.ui.components.CertificateDialog
import ch.brickinventoryapp.app.ui.components.CodeScan
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.collection.ui.screens.GalleryAndDetailRoute
import ch.brickinventoryapp.collection.ui.screens.GalleryRoute
import ch.brickinventoryapp.collection.ui.viewmodel.GalleryViewModel
import ch.brickinventoryapp.model.trust.CertificateUnresolved
import ch.brickinventoryapp.model.trust.CodeCheck
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.components.OfflineHint
import ch.brickinventoryapp.ui.listAndDetail
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.testing.PhotoStudio.Companion.ENGLISH
import ch.brickinventoryapp.ui.testing.PhotoStudio.Companion.level
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.testing.driveUntil
import ch.brickinventoryapp.uiinventory.outbox.WaitingList
import ch.brickinventoryapp.uistate.loading
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

/**
 * What only the app shows: the scaffold with its bar and the page “More”, the sign-out
 * confirmation, the snackbar above the bar, the offline hint with pending changes, the running
 * CSV import, the certificate question and the keyboard focus frame. The areas photograph their
 * own screens in their own src/test (PhotoGridTest and PhotoVariantsTest per area).
 *
 * Counter-check: a colour changed in Theme.kt → verifyRoborazziDebug red (measured on LoginPhotoGridTest).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ShellPhotoTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = Examples.World(ContextTexts(ctx))
    private val studio = PhotoStudio(compose) { name, ready, condition ->
        driveUntil(name, requests = { world.paths.requests.size }, condition = condition, ready = ready)
    }
    private val images = SampleImages.loader(ctx)
    private val before = Locale.getDefault()

    @After
    fun tearDown() {
        Locale.setDefault(before)
        studio.flat()
        world.close()
    }

    private fun galleryDone(vm: GalleryViewModel) =
        { vm.galleryState.value.let { it.sets.isNotEmpty() && it.stats != null && !it.fetch.loading } }

    /** As in CollectionGraph: on a wide window the gallery with its detail pane, which waits for a set. */
    @Composable
    private fun Gallery(vm: GalleryViewModel) = BoxWithConstraints {
        if (listAndDetail(maxWidth.value)) {
            GalleryAndDetailRoute(vm, world.entry(), images, open = null, onSetClick = {}, onScanBarcode = {}) {}
        } else {
            GalleryRoute(vm = vm, entryVm = world.entry(), imageLoader = images, onScanBarcode = {}, onSetClick = {})
        }
    }

    // ── Scaffold: app bar with four inventory destinations and “More” ──

    @Composable
    private fun Scaffold(
        gallery: GalleryViewModel,
        snackbar: SnackbarHostState = remember { SnackbarHostState() },
        pendingChanges: Int = 0,
        offlineStatus: Long? = null,
    ) {
        val nav = rememberNavController()
        // The same tabs as the app, from the resources: fixed German names stood in the English photo too.
        val tab = bottomBarTabs()
        // The title follows the destination as in the app (ToolsGraph sets nav_more).
        val target by nav.currentBackStackEntryAsState()
        val title = stringResource(
            if (target?.destination?.hasRoute<AppTarget.More>() == true) R.string.nav_more else R.string.nav_collection
        )
        MainScaffold(
            title = title,
            navController = nav,
            bottomNavItems = tab,
            snackbarHostState = snackbar,
            onTabTapped = {},
            pendingChanges = pendingChanges,
            // As in the app: the bar opens the list, hence its chevron.
            waiting = WaitingList(emptyList()) {},
        ) { outbox ->
            NavHost(nav, startDestination = CollectionTarget.Gallery) {
                composable<CollectionTarget.Gallery> {
                    Column {
                        // With the scaffold's outbox as in GalleryScreen: one banner names state and waiting changes.
                        OfflineHint(offlineStatus, outbox = outbox)
                        Gallery(gallery)
                    }
                }
                composable<AppTarget.More> {
                    MoreScreen(onTarget = nav::openOfMore, isAdmin = true, onLogout = {})
                }
            }
        }
    }

    private fun scaffoldPhoto(device: String, name: String = "scaffold", language: String = PhotoStudio.GERMAN) {
        val gallery = world.gallery().also { it.loadSets() }
        studio.show(
            name,
            device = device,
            language = language,
            ready = galleryDone(gallery),
            condition = { gallery.galleryState.value }
        ) { Scaffold(gallery) }
        studio.photo(name, device = device)
    }

    @Test fun scaffoldPhone() = scaffoldPhoto("phone")

    @Test fun scaffoldTablet() = scaffoldPhoto("tablet")

    /**
     * A phone held sideways gets the compact rail (height class below „medium“), not a bar taking a fifth of the
     * little height. Counter-check (not measured): navigationMode() without the height check →
     * red “the rail on a phone held sideways”.
     */
    @Test
    fun scaffoldLandscape() {
        scaffoldPhoto("landscape")
        compose.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)).fetchSemanticsNodes().let { tabs ->
            // Stacked in one column at the side, not spread along the bottom.
            assertTrue("the rail on a phone held sideways", tabs.size > 1 && tabs.map { it.boundsInRoot.left }.distinct().size == 1)
        }
    }

    /** A foldable opened flat: rail, list and detail side by side as on the tablet. */
    @Test fun scaffoldFoldable() = scaffoldPhoto("foldable")

    /** The bar in the longer Romance texts: every destination keeps its label on a phone. */
    @Test fun scaffoldFrench() = scaffoldPhoto("phone", "scaffold-fr", PhotoStudio.FRENCH)

    @Test fun scaffoldItalian() = scaffoldPhoto("phone", "scaffold-it", PhotoStudio.ITALIAN)

    /** The switcher Sets | Parts | Minifigures at 200 %: segments, scrollable sideways, no word broken. */
    @Test
    fun scaffoldFont200() {
        val gallery = world.gallery().also { it.loadSets() }
        studio.show(
            "scaffold-font200",
            font = 2.0f,
            ready = galleryDone(gallery),
            condition = { gallery.galleryState.value }
        ) { Scaffold(gallery) }
        studio.pause()
        studio.photo("scaffold-font200")
    }

    /**
     * A phone across at 200 %: the side bar keeps “More” on screen (only the selected destination labelled when
     * the height is short), the switcher takes one row and the title has yielded, so sets are visible on entry.
     * Counter-check (to be seen red when recorded): TabSidebar without its height check → “More” below the edge.
     */
    @Test
    fun scaffoldLandscapeFont200() {
        val gallery = world.gallery().also { it.loadSets() }
        studio.show(
            "scaffold-font200",
            device = "landscape",
            font = 2.0f,
            ready = galleryDone(gallery),
            condition = { gallery.galleryState.value }
        ) { Scaffold(gallery) }
        studio.pause()
        studio.photo("scaffold-font200", device = "landscape")
    }

    /**
     * A foldable on the table: the gallery sizes its entries for the half above the fold, so rows instead of
     * tiles cut by the hinge. Counter-check (to be seen red when recorded): rememberTabletopFold() returning
     * null → tiles across the fold.
     */
    @Test
    fun scaffoldTabletop() {
        studio.halfOpened()
        scaffoldPhoto("tabletop")
    }

    /** Scrolled at 200 %: the switcher has yielded with the app bar, the sets take the height. */
    @Test
    fun scaffoldFont200Scrolled() {
        val gallery = world.gallery().also { it.loadSets() }
        studio.show(
            "scaffold-font200-scrolled",
            font = 2.0f,
            ready = galleryDone(gallery),
            condition = { gallery.galleryState.value }
        ) { Scaffold(gallery) }
        compose.onAllNodes(hasScrollToIndexAction()).onFirst().performTouchInput { swipeUp() }
        studio.pause()
        studio.photo("scaffold-font200-scrolled")
    }

    /** The page “More”: all other destinations grouped, with the dot for a new version. */
    private fun morePhoto(
        device: String,
        dark: Boolean,
        name: String = "more",
        font: Float = 1f,
        language: String? = PhotoStudio.GERMAN
    ) {
        val gallery = world.gallery().also { it.loadSets() }
        studio.show(
            name,
            dark = dark,
            device = device,
            language = language,
            font = font,
            ready = galleryDone(gallery),
            condition = { gallery.galleryState.value }
        ) { Scaffold(gallery) }
        // At large font only the selected destination is labelled; the others carry their name as description.
        val more = ctx.getString(R.string.nav_more)
        compose.onNode((hasText(more) or hasContentDescription(more)) and hasClickAction()).performClick()
        compose.waitForIdle()
        studio.photo(name, dark = dark, device = device)
    }

    @Test fun morePhone() = morePhoto("phone", dark = true)

    @Test fun moreTablet() = morePhoto("tablet", dark = false)

    @Test fun moreFont200() = morePhoto("phone", dark = false, name = "more-font200", font = 2f)

    @Test fun moreEnglish() = morePhoto("phone", dark = false, name = "more-en", language = ENGLISH)

    @Test fun moreFrench() = morePhoto("phone", dark = false, name = "more-fr", language = PhotoStudio.FRENCH)

    @Test fun moreItalian() = morePhoto("phone", dark = false, name = "more-it", language = PhotoStudio.ITALIAN)

    /** The confirmation before sign-out — the same design as when deleting a set. */
    private fun dialogLogoutPhoto(name: String, dark: Boolean, device: String, font: Float) {
        studio.show(name, dark = dark, device = device, font = font) {
            MoreScreen({}, isAdmin = false, onLogout = {})
        }
        compose.onNodeWithText("Abmelden").performClick()
        compose.waitForIdle()
        studio.dialogPhoto(name, "classic", dark, device, font)
    }

    @Test fun logoutDialog() = dialogLogoutPhoto("dialog-logout", true, "phone", 1f)

    @Test fun dialogLogoutFont200() = dialogLogoutPhoto("dialog-logout-font200", false, "phone", 2f)

    @Test fun dialogLogoutTablet() = dialogLogoutPhoto("dialog-logout", false, "tablet", 1f)

    /** The message after deleting with „Rückgängig“ — above the bottom bar, the set already out of the grid. */
    private fun snackbarPhoto(device: String, dark: Boolean) {
        val gallery = world.gallery().also { it.loadSets() }
        world.settle("snackbar (geladen)", galleryDone(gallery)) { gallery.galleryState.value }
        gallery.markForDeletion(Examples.SET, "Millennium Falcon")
        val message = SnackbarHostState()
        studio.show(
            "snackbar",
            dark = dark,
            device = device,
            ready = galleryDone(gallery),
            condition = { gallery.galleryState.value }
        ) {
            Scaffold(gallery, snackbar = message)
            // The app's own sentence, or the photo shows quotation marks and words no user sees.
            val deleted = stringResource(R.string.vm_set_deleted, "Millennium Falcon")
            val undo = stringResource(R.string.common_undo)
            LaunchedEffect(Unit) {
                message.showSnackbar(deleted, actionLabel = undo, duration = SnackbarDuration.Indefinite)
            }
        }
        studio.pause()
        studio.photo("snackbar", dark = dark, device = device)
    }

    @Test fun snackbarPhone() = snackbarPhoto("phone", false)

    @Test fun snackbarTabletDark() = snackbarPhoto("tablet", true)

    /** Without network: hint with state above the list, three changes wait in the outbox. */
    @Test fun offline() = offlinePhoto("offline", 1f)

    @Test fun offlineFont200() = offlinePhoto("offline-font200", 2f)

    private fun offlinePhoto(name: String, font: Float) {
        val gallery = world.gallery().also { it.loadSets() }
        studio.show(name, font = font, ready = galleryDone(gallery), condition = { gallery.galleryState.value }) {
            Scaffold(gallery, pendingChanges = 3, offlineStatus = 1_793_000_000_000L)
        }
        studio.pause()
        studio.photo(name)
    }

    private fun csvRunningPhoto(dark: Boolean, device: String) {
        studio.show("csv-import-running", dark = dark, device = device, wait = false) {
            Column {
                CsvImportBanner(
                    CsvProgress(
                        done = 37,
                        total = 120,
                        current = "75192-1 Millennium Falcon",
                        ok = 35,
                        warn = 1,
                        err = 1
                    ),
                    running = true,
                    onCancel = {}
                )
            }
        }
        studio.pause()
        studio.photo("csv-import-running", dark = dark, device = device)
    }

    @Test fun csvImportRunningPhone() = csvRunningPhoto(false, "phone")

    @Test fun csvImportRunningTabletDark() = csvRunningPhoto(true, "tablet")

    /** First contact: the QR code from the web app as the main path, typing folded behind „Ohne QR-Code“. */
    private fun certificatePhoto(dark: Boolean, font: Float) {
        val name = level("dialog-certificate", font)
        val question = CertificateUnresolved(
            "brick.example.org:443",
            "3F:A1:09:7C:22:5D:E8:41:9B:0C:66:D2:7A:13:F4:88:51:2E:C9:07:B6:4D:30:9A:E1:75:2C:68:0F:D3:4B:91",
            CertificateUnresolved.Kind.FIRST_CONTACT
        )
        studio.showDialog(name, dark = dark, font = font) {
            CertificateDialog(
                question,
                userCaEnabled = false,
                trustOn = { true },
                onUserCa = {},
                onCancel = {},
                codeScan = CodeScan(trust = { CodeCheck.DOES_NOT_MATCH }) { _, _ -> }
            )
        }
        studio.dialogPhoto(name, "classic", dark, "phone", font)
    }

    @Test fun dialogCertificateLight() = certificatePhoto(false, 1f)

    @Test fun dialogCertificateDark() = certificatePhoto(true, 1f)

    @Test fun dialogCertificateFont200() = certificatePhoto(false, 2f)

    /** The way without a QR code, as it opens behind „Ohne QR-Code“: the field and its instructions. */
    @Test fun dialogCertificateManualLight() {
        val name = "dialog-certificate-manual"
        val question = CertificateUnresolved(
            "brick.example.org:443",
            "P6EJfCJd6EGbDGbSehP0iFEuyQe2TTCa4XUsaA/TS5E=",
            CertificateUnresolved.Kind.FIRST_CONTACT
        )
        studio.showDialog(name, dark = false, font = 1f) {
            CertificateDialog(question, userCaEnabled = false, trustOn = { true }, onUserCa = {}, onCancel = {})
        }
        studio.dialogPhoto(name, "classic", false, "phone", 1f)
    }

    /** Without a known CA: scanning the web app's code first, the manual comparison below it. */
    @Test fun dialogCertificateScanLight() {
        val name = "dialog-certificate-scan"
        val question = CertificateUnresolved(
            "brick.example.org:443",
            "P6EJfCJd6EGbDGbSehP0iFEuyQe2TTCa4XUsaA/TS5E=",
            CertificateUnresolved.Kind.UNKNOWN_CA
        )
        studio.showDialog(name, dark = false, font = 1f) {
            CertificateDialog(
                question,
                userCaEnabled = true,
                trustOn = { true },
                onUserCa = {},
                onCancel = {},
                codeScan = CodeScan(trust = { CodeCheck.DOES_NOT_MATCH }) { _, _ -> }
            )
        }
        studio.dialogPhoto(name, "classic", false, "phone", 1f)
    }

    /** Added without network: hint with state, one pending change, the set marked „wartet“ and the message. */
    private fun addOfflinePhoto(dark: Boolean, font: Float) {
        val name = level("add-offline", font)
        kotlinx.coroutines.runBlocking {
            world.t.store.queue.buffer(
                ch.brickinventoryapp.offline.Editing.RecordSet(
                    ch.brickinventoryapp.model.domain.EntryRequest(setNumber = "10276-1")
                )
            )
        }
        val gallery = world.gallery().also { it.loadSets() }
        val message = SnackbarHostState()
        studio.show(name, dark = dark, font = font, ready = galleryDone(gallery), condition = { gallery.galleryState.value }) {
            // Resolved in the photo's configuration (de-CH): read from ctx before show(), it came in English.
            val text = pluralStringResource(R.plurals.offline_outbox, 1, 1)
            Scaffold(gallery, snackbar = message, pendingChanges = 1, offlineStatus = 1_793_000_000_000L)
            LaunchedEffect(Unit) { message.showSnackbar(text, duration = SnackbarDuration.Indefinite) }
        }
        studio.pause()
        studio.photo(name, dark = dark)
    }

    @Test fun addOfflineLight() = addOfflinePhoto(false, 1f)

    @Test fun addOfflineDark() = addOfflinePhoto(true, 1f)

    @Test fun addOfflineFont200() = addOfflinePhoto(false, 2f)

    /** The frame around the destination with keyboard focus, here the wishlist on the page “More”. */
    private fun focusPhoto(dark: Boolean, font: Float) {
        val name = level("focus-frame", font)
        studio.show(name, dark = dark, font = font) {
            val mode = LocalInputModeManager.current
            LaunchedEffect(Unit) { mode.requestInputMode(InputMode.Keyboard) }
            MoreScreen({}, isAdmin = false, onLogout = {})
        }
        val target = ctx.getString(R.string.comparison_title)
        compose.onNode(hasText(target) and hasClickAction()).performSemanticsAction(SemanticsActions.RequestFocus)
        compose.waitForIdle()
        studio.pause()
        studio.photo(name, dark = dark)
    }

    @Test fun focusFrameLight() = focusPhoto(false, 1f)

    @Test fun focusFrameDark() = focusPhoto(true, 1f)

    @Test fun focusFrameFont200() = focusPhoto(false, 2f)

    private fun Examples.World.settle(name: String, ready: () -> Boolean, condition: () -> Any?) =
        driveUntil(name, requests = { paths.requests.size }, condition = condition, ready = ready)
}
