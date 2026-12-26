package ch.brickinventoryapp.collection

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.collection.ui.BarcodeUiState
import ch.brickinventoryapp.collection.ui.dialogs.BarcodeDialogState
import ch.brickinventoryapp.collection.ui.dialogs.BarcodeResultDialog
import ch.brickinventoryapp.collection.ui.screens.AcquisitionManagementRoute
import ch.brickinventoryapp.collection.ui.screens.AddSetDialog
import ch.brickinventoryapp.collection.ui.screens.BarcodeScannerScreen
import ch.brickinventoryapp.collection.ui.screens.ComparisonScreen
import ch.brickinventoryapp.collection.ui.screens.GalleryAndDetailRoute
import ch.brickinventoryapp.collection.ui.screens.GalleryRoute
import ch.brickinventoryapp.collection.ui.screens.SetDetailRoute
import ch.brickinventoryapp.collection.ui.screens.WantedRoute
import ch.brickinventoryapp.collection.ui.viewmodel.ComparisonActions
import ch.brickinventoryapp.collection.ui.viewmodel.ComparisonUiState
import ch.brickinventoryapp.collection.ui.viewmodel.GalleryViewModel
import ch.brickinventoryapp.collection.ui.viewmodel.SetDetailViewModel
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.state.testing.SampleWorld
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.components.TABLETOP_TAG
import ch.brickinventoryapp.ui.screens.CameraPermissionHint
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.testing.PhotoStudio.Companion.ENGLISH
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.loading
import org.junit.After
import org.junit.Assert
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowDialog
import java.util.Locale

/**
 * What CollectionPhotoGridTest does not cover, once each: the remaining designs, English, font
 * 130 % and 200 %, dialogs, loading, error and empty, four-digit amounts on 360 dp, list and
 * detail side by side on the tablet, the filter sheet, the scanner and the purchases.
 *
 * Counter-check: a colour changed in Theme.kt → verifyRoborazziDebug red (measured on
 * LoginPhotoGridTest). The dialogs at 200 % also check that the font reaches the dialog window
 * (dialog-font-local-only: without setFontScale → red “dialogSetAddFont200”); location-field-narrow
 * → red “addDialogSet”.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  TabletopSplit lays out flat whatever the fold → red “a tabletop layout” (scannerTabletop, detailTabletop)
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CollectionPhotoVariantsTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = CollectionWorld(ContextTexts(ctx))
    private val studio = PhotoStudio(compose, world::settle)
    private val images = SampleImages.loader(ctx)
    private val before = Locale.getDefault()

    @After
    fun tearDown() {
        studio.flat()
        Locale.setDefault(before)
        world.close()
    }

    private fun galleryDone(vm: GalleryViewModel) =
        { vm.galleryState.value.let { it.sets.isNotEmpty() && it.stats != null && !it.fetch.loading } }

    private fun detailDone(vm: SetDetailViewModel) = {
        vm.setDetailState.value.let { s ->
            s.setDetail != null && s.setPrice != null && s.priceHistory != null && s.acquisitions.isNotEmpty() &&
                !s.detailFetch.loading && !s.priceFetch.loading && !s.historyFetch.loading && !s.purchasesFetch.loading
        }
    }

    @Composable
    private fun Gallery(vm: GalleryViewModel) =
        GalleryRoute(vm = vm, entryVm = world.entry(), imageLoader = images, onScanBarcode = {}, onSetClick = {})

    @Composable
    private fun Detail(vm: SetDetailViewModel) =
        SetDetailRoute(setNumber = SampleWorld.SET, vm = vm, serverUrl = "", imageLoader = images, onBack = {
        }, onDelete = {}, addresses = NetworkAddressRules)

    private fun galleryPhoto(
        name: String,
        design: String = "classic",
        dark: Boolean = false,
        language: String? = PhotoStudio.GERMAN,
        font: Float = 1f,
        device: String = "phone",
    ) {
        val vm = world.gallery().also { it.loadSets() }
        studio.show(
            name,
            design,
            dark,
            device = device,
            language = language,
            font = font,
            ready = galleryDone(vm),
            condition = { vm.galleryState.value }
        ) { Gallery(vm) }
        studio.photo(name, design, dark, device)
    }

    private fun detailPhoto(
        name: String,
        design: String = "classic",
        dark: Boolean = false,
        language: String? = PhotoStudio.GERMAN,
        font: Float = 1f,
        device: String = "phone",
    ) {
        val vm = world.setDetail()
        studio.show(
            name,
            design,
            dark,
            device = device,
            language = language,
            font = font,
            ready = detailDone(vm),
            condition = { vm.setDetailState.value }
        ) { Detail(vm) }
        studio.photo(name, design, dark, device)
    }

    // One test each, because a Compose rule may draw only once per test.

    @Test fun galleryColorSlotsLight() = galleryPhoto("gallery", "color-fan")

    @Test fun galleryColorSlotsDark() = galleryPhoto("gallery", "color-fan", dark = true)

    @Test fun galleryGlossyLight() = galleryPhoto("gallery", "glossy")

    @Test fun galleryGlossyDark() = galleryPhoto("gallery", "glossy", dark = true)

    @Test fun galleryWorkbench() = galleryPhoto("gallery", "workbench")

    @Test fun detailColorSlots() = detailPhoto("set-detail", "color-fan")

    @Test fun detailGlossyDark() = detailPhoto("set-detail", "glossy", dark = true)

    @Test fun detailWorkbench() = detailPhoto("set-detail", "workbench")

    // All numbers of a set fit together: market price 1'249.90, purchase price 1'049.00, i.e. +19.2 %.
    private fun detailExpensivePhoto(name: String, font: Float) {
        world.paths.responses["/api/v2/sets/75192-1/price"] =
            """{"success":true,"set_number":"75192-1","currency":"CHF","avg_price":1249.9,"min_price":1180.0,"max_price":1320.0,"qty_avg_price":1249.9,"pnl_amount":200.9}"""
        world.paths.responses["/api/v2/sets/75192-1/acquisitions"] = """{"success":true,"acquisitions":[
            {"id":1,"quantity":1,"purchase_price":1049.0,"condition":"N","currency":"CHF","created_at":"2026-03-14T10:00:00Z"}]}"""
        world.paths.responses["/api/v2/sets/75192-1"] = """{"success":true,"quantity":1,"set":{"set_number":"75192-1",
            "image_local":"/beispiel/set1.png","name":"Millennium Falcon","year":2017,"theme":"Star Wars","quantity":1,
            "num_parts":7541,"minifigs":7,"added_at":"2026-03-14T10:00:00Z","avg_purchase_price":1049.0}}"""
        world.paths.responses["/api/v2/sets/75192-1/price-history"] = """{"success":true,"set_number":"75192-1","currency":"CHF",
            "by_condition":{"N":{"market_price":1249.9,"purchase_price":1049.0,"pnl_pct":"19.2","pnl_percent":19.2}},
            "chart":{"values":[{"name":"N","values":[{"x":"2026-08-01","y":1210.0},{"x":"2026-09-01","y":1231.0},{"x":"2026-10-01","y":1249.9}],"firstRealIndex":0}],
                     "x":["2026-08-01","2026-09-01","2026-10-01"]},
            "pnl_percent":19.2,"purchase_price":1049.0}"""
        val vm = world.setDetail()
        studio.show(name, device = "narrow", font = font, ready = detailDone(vm), condition = { vm.setDetailState.value }) { Detail(vm) }
        studio.pause()
        studio.photo(name, device = "narrow")
    }

    /** With parts marked missing in the build list: the count stands under the way there. */
    private fun detailMissingPhoto(name: String, font: Float) {
        val detail = "/api/v2/sets/${SampleWorld.SET}"
        world.paths.responses[detail] = world.paths.responses.getValue(detail)
            .replaceFirst("\"set_number\"", "\"missing_parts\":3,\"set_number\"")
        val vm = world.setDetail()
        studio.show(name, font = font, ready = detailDone(vm), condition = { vm.setDetailState.value }) { Detail(vm) }
        compose.onNode(
            hasScrollToNodeAction()
        ).performScrollToNode(hasText(ctx.resources.getQuantityString(R.plurals.parts_missing, 3, "3")))
        compose.waitForIdle()
        studio.photo(name)
    }

    @Test fun detailMissing() = detailMissingPhoto("set-detail-missing", 1f)

    @Test fun detailMissingFont200() = detailMissingPhoto("set-detail-missing-font200", 2f)

    @Test fun detailFourDigitNarrow() = detailExpensivePhoto("set-detail-four-digit", 1f)

    @Test fun detailFourDigitNarrowFont200() = detailExpensivePhoto("set-detail-four-digit-font200", 2f)

    @Test fun galleryEnglish() = galleryPhoto("gallery-en", language = ENGLISH)

    @Test fun detailEnglish() = detailPhoto("set-detail-en", language = ENGLISH)

    @Test fun galleryFont130() = galleryPhoto("gallery-font130", font = 1.3f)

    @Test fun galleryFont200() = galleryPhoto("gallery-font200", font = 2.0f)

    @Test fun detailFont130() = detailPhoto("set-detail-font130", font = 1.3f)

    @Test fun detailFont200() = detailPhoto("set-detail-font200", font = 2.0f)

    @Test
    fun wantedFont200() {
        val vm = world.wantedList().also { it.loadWanted() }
        studio.show(
            "wanted-list-font200",
            font = 2.0f,
            ready = { vm.wantedState.value.wantedItem.isNotEmpty() },
            condition = { vm.wantedState.value }
        ) {
            WantedRoute(vm = vm, imageLoader = images, onScan = {}, onOpenSingle = { _, _ -> }, addresses = NetworkAddressRules)
        }
        studio.photo("wanted-list-font200")
    }

    // ── Dialogs ──

    private fun dialogWantedItemPhoto(name: String, dark: Boolean, font: Float, device: String = "phone") {
        val vm = world.wantedList().also { it.loadWanted() }
        studio.show(
            name,
            dark = dark,
            font = font,
            device = device,
            ready = { vm.wantedState.value.wantedItem.isNotEmpty() },
            condition = { vm.wantedState.value }
        ) {
            WantedRoute(vm = vm, imageLoader = images, onScan = {}, onOpenSingle = { _, _ -> }, addresses = NetworkAddressRules)
        }
        // The dialog focuses its first field; the blinking cursor never lets Compose come to rest.
        compose.mainClock.autoAdvance = false
        compose.onNodeWithContentDescription(ctx.getString(R.string.wanted_add_title)).performClick()
        studio.dialogOpening()
        studio.dialogPhoto(name, "classic", dark, device, font)
    }

    @Test fun createDialogWantedItem() = dialogWantedItemPhoto("dialog-wanted-item", true, 1f)

    @Test fun dialogWantedItemTablet() = dialogWantedItemPhoto("dialog-wanted-item", false, 1f, "tablet")

    @Test fun dialogWantedItemFont200() = dialogWantedItemPhoto("dialog-wanted-item-font200", false, 2f)

    // ── List and detail side by side (tablet) ──

    @Test
    fun wantedWithDetailTablet() {
        // The detail shows the same price as the row next to it (449.95), instead of „wird geladen“.
        world.paths.responses["/api/v2/wanted/10294-1/prices"] = """{"success":true,"currency":"CHF",
            "current":{"N":{"condition":"N","avg_price":449.95,"min_price":420.0,"max_price":480.0}}}"""
        world.paths.responses["/api/v2/catalog/sets/10294-1"] = """{"success":true,"set":{"set_number":"10294-1",
            "name":"Titanic","year":2021,"theme_name":"Icons","num_parts":9090,"image_local":"/beispiel/set2.png","minifigs":4}}"""
        world.paths.responses["/api/v2/sets/10294-1/price-history"] = """{"success":true,"set_number":"10294-1","currency":"CHF",
            "by_condition":{"N":{"market_price":449.95}},
            "chart":{"values":[{"name":"N","values":[{"x":"2026-08-01","y":431.0},{"x":"2026-09-01","y":440.0},{"x":"2026-10-01","y":449.95}],"firstRealIndex":0}],
                     "x":["2026-08-01","2026-09-01","2026-10-01"]}}"""
        val vm = world.wantedList().also { it.loadWanted() }
        studio.show(
            "wanted-list-detail",
            device = "tablet",
            ready = { vm.wantedState.value.wantedItem.isNotEmpty() },
            condition = { vm.wantedState.value }
        ) {
            WantedRoute(
                vm = vm,
                imageLoader = images,
                sideBySide = true,
                onScan = {},
                onOpenSingle = { _, _ -> },
                addresses = NetworkAddressRules
            )
        }
        compose.onNode(hasText("Titanic", substring = true) and hasClickAction()).performClick()
        // Compose first: the detail starts its own loading (LaunchedEffect).
        compose.waitForIdle()
        world.settle(
            "merkliste-detail (offen)",
            { vm.wantedItemDetailState.value.let { !it.fetch.loading && it.prices != null } },
            { vm.wantedItemDetailState.value }
        )
        compose.waitForIdle()
        studio.pause()
        studio.photo("wanted-list-detail", device = "tablet")
    }

    @Test
    fun galleryWithDetailTablet() {
        val gallery = world.gallery().also { it.loadSets() }
        val detail = world.setDetail()
        studio.show(
            "gallery-with-detail",
            device = "tablet",
            ready = { galleryDone(gallery)() && detailDone(detail)() },
            condition = { gallery.galleryState.value }
        ) {
            GalleryAndDetailRoute(gallery, world.entry(), images, open = SampleWorld.SET, onSetClick = {}, onScanBarcode = {}) {
                Detail(detail)
            }
        }
        studio.pause()
        studio.photo("gallery-with-detail", device = "tablet")
    }

    /** Adding: the gallery's dialog with number, quantity, price, condition and storage location. */
    @Test fun addDialogSet() = dialogSetAddPhoto("dialog-set-add", 1f)

    /** At 200 % condition and storage location stand as chips or full row, nothing breaks within a word. */
    @Test fun dialogSetAddFont200() = dialogSetAddPhoto("dialog-set-add-font200", 2f)

    /** On the tablet the dialog stands in its Material width above the surface. */
    @Test fun dialogSetAddTablet() = dialogSetAddPhoto("dialog-set-add", 1f, device = "tablet")

    private fun dialogSetAddPhoto(name: String, font: Float, device: String = "phone") {
        studio.showDialog(name, device = device, font = font) {
            AddSetDialog(
                onDismiss = {},
                onAdd = {},
                storageLocations = listOf("Keller", "Estrich"),
                immediatelyFocus = false,
                currency = CurrencyCode.CHF,
                onScan = {},
                suggest = { emptyList() }
            )
        }
        studio.dialogPhoto(name, "classic", false, device, font)
        if (font == 1f && device == "phone") {
            // One pattern for all adding dialogs: the storage location is as wide as the set number.
            val root = studio.composeRoot(ShadowDialog.getLatestDialog().window!!.decorView) ?: error("no Compose in the dialog")
            fun width(label: Int): Float {
                val searched = ctx.getString(label)
                fun search(n: SemanticsNode): SemanticsNode? =
                    if (SemanticsActions.SetText in n.config &&
                        n.config.getOrNull(SemanticsProperties.Text)?.any { it.text == searched } == true
                    ) {
                        n
                    } else {
                        n.children.firstNotNullOfOrNull { search(it) }
                    }
                return checkNotNull(search(root.semanticsOwner.rootSemanticsNode)) { "no field “$searched”" }.boundsInRoot.width
            }
            Assert.assertEquals(
                "storage location as wide as the set number",
                width(R.string.gallery_set_by_number_or_name),
                width(R.string.detail_storage),
                1f
            )
        }
    }

    // ── Loading, error, empty ──

    @Test
    fun galleryLoads() {
        // The response stays away; the clock stands so that the loading animation gives a fixed image.
        world.paths.missing += "/api/v2/sets"
        val gallery = world.gallery().also { it.loadSets() }
        compose.mainClock.autoAdvance = false
        studio.show("gallery-loading", wait = false) { Gallery(gallery) }
        compose.mainClock.advanceTimeBy(300)
        studio.photo("gallery-loading")
    }

    @Test
    fun galleryError() {
        studio.germanBeforeLoading()
        world.paths.codes["/api/v2/sets"] = 500
        val gallery = world.gallery().also { it.loadSets() }
        studio.show(
            "gallery-error",
            ready = { gallery.galleryState.value.let { !it.fetch.loading && it.fetch is Load.Failure } },
            condition = { gallery.galleryState.value }
        ) { Gallery(gallery) }
        studio.pause()
        studio.photo("gallery-error")
    }

    @Test
    fun wantedEmpty() {
        world.paths.responses["/api/v2/wanted"] = """{"success":true,"item":[]}"""
        val vm = world.wantedList().also { it.loadWanted() }
        studio.show(
            "wanted-list-empty",
            dark = true,
            ready = { vm.wantedState.value.let { !it.fetch.loading && it.fetch !is Load.Failure } },
            condition = { vm.wantedState.value }
        ) {
            WantedRoute(vm = vm, imageLoader = images, onScan = {}, onOpenSingle = { _, _ -> }, addresses = NetworkAddressRules)
        }
        studio.photo("wanted-list-empty", dark = true)
    }

    @Test fun comparison() = comparisonPhoto("comparison", 1f)

    @Test fun comparisonDark() = comparisonPhoto("comparison", 1f, dark = true)

    @Test fun comparisonFont200() = comparisonPhoto("comparison-font200", 2f)

    private fun comparisonPhoto(name: String, font: Float, dark: Boolean = false) {
        studio.show(name, dark = dark, font = font) { ComparisonScreen(ComparisonUiState(), NoComparison, addresses = NetworkAddressRules) }
        studio.pause()
        studio.photo(name, dark = dark)
    }

    /** The filter sheet with storage location and theme; the sample data alone had neither. */
    @Test
    fun filterSheetGallery() {
        world.paths.responses["/api/v2/sets"] = SampleWorld.RESPONSES.first { it.first == "/api/v2/sets" }.second
            .replaceFirst("\"total\":3,", "\"total\":3,\"themes\":[\"Icons\",\"Ideas\",\"Star Wars\"],")
        world.paths.responses["/api/v2/storage"] = """{"success":true,"locations":[
            {"location":"Keller","sets":2,"parts":40},{"location":"Regal Wohnzimmer","sets":1,"parts":0}]}"""
        val vm = world.gallery().also { it.refresh() }
        studio.show("filter-gallery", ready = {
            galleryDone(vm)() && vm.storageState.value.locations.isNotEmpty() &&
                vm.galleryState.value.galleryThemes.isNotEmpty()
        }, condition = { vm.galleryState.value }) { Gallery(vm) }
        compose.onNodeWithContentDescription(ctx.getString(R.string.filter_button)).performClick()
        compose.waitForIdle()
        studio.sheetRaise()
        studio.sheetPhoto(ctx.getString(R.string.filter_title), "filter-gallery", "classic", false, "phone")
    }

    @Test
    fun wantedError() {
        studio.germanBeforeLoading()
        world.paths.codes["/api/v2/wanted"] = 500
        val vm = world.wantedList().also { it.loadWanted() }
        studio.show(
            "wanted-list-error",
            ready = { vm.wantedState.value.let { !it.fetch.loading && it.fetch is Load.Failure } },
            condition = { vm.wantedState.value }
        ) {
            WantedRoute(vm = vm, imageLoader = images, onScan = {}, onOpenSingle = { _, _ -> }, addresses = NetworkAddressRules)
        }
        studio.pause()
        studio.photo("wanted-list-error")
    }

    @Test
    fun galleryTabletFont200() {
        val vm = world.gallery().also { it.loadSets() }
        studio.show(
            "gallery-font200",
            device = "tablet",
            font = 2f,
            ready = galleryDone(vm),
            condition = { vm.galleryState.value }
        ) { Gallery(vm) }
        studio.photo("gallery-font200", device = "tablet")
    }

    /**
     * A phone across: every set fits the grid's height, so the add button never sits on one cut off.
     * Counter-check: `tooTall` left out of the row choice in GalleryRaster → red “Millennium Falcon taller …”
     * (three 4:3 tiles side by side stood higher than the grid).
     */
    @Test
    fun galleryAcross() {
        val vm = world.gallery().also { it.loadSets() }
        studio.show("gallery", device = "landscape", ready = galleryDone(vm), condition = { vm.galleryState.value }) { Gallery(vm) }
        studio.photo("gallery", device = "landscape")
        val grid = compose.onAllNodes(hasScrollToIndexAction()).fetchSemanticsNodes().maxOf { it.boundsInRoot.height }
        val card = compose.onAllNodes(hasText("Millennium Falcon", substring = true) and hasClickAction())
            // size, not boundsInRoot: the grid clips, a cut-off tile would look exactly as high as the grid.
            .fetchSemanticsNodes().maxOf { it.size.height.toFloat() }
        Assert.assertTrue("Millennium Falcon taller than the grid ($card > $grid)", card <= grid)
    }

    /** Across at 200 %: rows, figures and search stay usable in the low window. */
    @Test fun galleryAcrossFont200() = galleryPhoto("gallery-font200", font = 2.0f, device = "landscape")

    // ── Scanner, barcode and purchases ──

    // Without a camera only the overlay: frame, hint, light and close.
    private fun scannerPhoto(device: String) {
        studio.show("scanner", device = device, wait = false) {
            BarcodeScannerScreen(onResult = {}, onDismiss = {}, withoutCamera = true)
        }
        studio.pause()
        studio.photo("scanner", dark = true, device = device)
    }

    @Test fun scannerPhone() = scannerPhoto("phone")

    @Test fun scannerTablet() = scannerPhoto("tablet")

    // ── Window classes: phone across, foldable opened flat and on the table ──

    @Test fun scannerLandscape() = scannerPhoto("landscape")

    @Test fun scannerFoldable() = scannerPhoto("foldable")

    /**
     * On the table the frame stays above the fold, where one looks, and typing the number sits below it.
     * Counter-checks (not measured): CameraOverlay without TabletopSplit → red “a tabletop
     * layout”; top and bottom swapped → red “typing below the fold”.
     */
    @Test
    fun scannerTabletop() {
        studio.halfOpened()
        scannerPhoto("tabletop")
        compose.onNodeWithTag(TABLETOP_TAG).fetchSemanticsNode("a tabletop layout")
        val root = compose.onRoot().fetchSemanticsNode().boundsInRoot
        val typeIn = compose.onNode(hasText(ctx.getString(R.string.scanner_number_type_in)) and hasClickAction())
            .fetchSemanticsNode().boundsInRoot
        Assert.assertTrue("typing below the fold ($typeIn)", typeIn.top >= root.height / 2)
    }

    @Test fun detailLandscape() = detailPhoto("set-detail", device = "landscape")

    @Test fun detailTablet() = detailPhoto("set-detail", device = "tablet")

    @Test fun detailFoldable() = detailPhoto("set-detail", device = "foldable")

    /** On the table image and prices above the fold, the fields below it (SetDetailColumns). */
    @Test
    fun detailTabletop() {
        studio.halfOpened()
        detailPhoto("set-detail", device = "tabletop")
        compose.onNodeWithTag(TABLETOP_TAG).fetchSemanticsNode("a tabletop layout")
    }

    @Test
    fun scannerPermission() {
        studio.show("scanner-permission", wait = false) {
            Box(Modifier.fillMaxSize().background(Color.Black)) {
                CameraPermissionHint(
                    stringResource(R.string.scanner_camera_purpose_barcode),
                    stringResource(R.string.scanner_number_type_in),
                    typeInOn = {},
                    onAllow = {}
                )
            }
        }
        studio.pause()
        studio.photo("scanner-permission", dark = true)
    }

    private fun barcodePhoto(dark: Boolean) {
        // The account's currency as on every other card (CHF), not the state's default.
        val condition = BarcodeDialogState(
            AppUiState(currency = CurrencyCode.CHF),
            ScopeUiState(),
            BarcodeUiState(result = "75192-1", setName = "Millennium Falcon", ownershipQuantity = 1),
            StorageUiState()
        )
        studio.showDialog("dialog-barcode-result", dark = dark) {
            BarcodeResultDialog(condition, world.entry(), images, addresses = NetworkAddressRules)
        }
        studio.dialogPhoto("dialog-barcode-result", "classic", dark, "phone", 1f)
    }

    @Test fun dialogBarcodeResult() = barcodePhoto(false)

    @Test fun dialogBarcodeResultDark() = barcodePhoto(true)

    private fun purchasePricesPhoto(dark: Boolean, device: String) {
        val vm = world.purchases()
        studio.show("purchase-prices", dark = dark, device = device) {
            AcquisitionManagementRoute(vm, type = ItemKind.SET, id = SampleWorld.SET, title = "Millennium Falcon", onBack = {})
        }
        studio.pause()
        studio.photo("purchase-prices", dark = dark, device = device)
    }

    @Test fun purchasePricesPhone() = purchasePricesPhoto(false, "phone")

    @Test fun purchasePricesTabletDark() = purchasePricesPhoto(true, "tablet")
}

/** The photo shows the empty page; nothing on it is pressed. */
private object NoComparison : ComparisonActions {
    override fun setSearch(text: String) = Unit
    override fun clearSearch() = Unit
    override fun openScanner() = Unit
    override fun closeScanner() = Unit
    override fun scanned(barcode: String) = Unit
    override fun search() = Unit
    override fun queryOpened() = Unit
}
