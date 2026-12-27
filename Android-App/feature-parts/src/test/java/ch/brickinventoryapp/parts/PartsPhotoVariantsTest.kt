package ch.brickinventoryapp.parts

import android.content.Context
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.parts.ui.PartListUiState
import ch.brickinventoryapp.parts.ui.PartsListAndDetailRoute
import ch.brickinventoryapp.parts.ui.PartsTarget
import ch.brickinventoryapp.parts.ui.PlPart
import ch.brickinventoryapp.parts.ui.PlSet
import ch.brickinventoryapp.parts.ui.SetBuildListUiState
import ch.brickinventoryapp.parts.ui.WantedUiState
import ch.brickinventoryapp.parts.ui.screens.ManualItemDetailRoute
import ch.brickinventoryapp.parts.ui.screens.MinifigsRoute
import ch.brickinventoryapp.parts.ui.screens.PartsListScreen
import ch.brickinventoryapp.parts.ui.screens.PartsRoute
import ch.brickinventoryapp.parts.ui.screens.SetBuildListScreen
import ch.brickinventoryapp.parts.ui.screens.buildListsGroups
import ch.brickinventoryapp.parts.ui.viewmodel.SetBuildListActions
import ch.brickinventoryapp.parts.ui.viewmodel.WantedActions
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.testing.PhotoStudio.Companion.ENGLISH
import ch.brickinventoryapp.ui.testing.PhotoStudio.Companion.level
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.loading
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

/**
 * What PartsPhotoGridTest does not cover, once each: English, font 200 %, the build list, the
 * adding dialogs, the part detail as sheet and side by side, the single page of a manually added
 * part, empty and failed lists.
 *
 * Counter-checks:
 *   A  (26.12.2026) the number field beside a row left out → red “setBuildListLight”
 *   B  a colour changed in Theme.kt → verifyRoborazziDebug red (measured on LoginPhotoGridTest).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PartsPhotoVariantsTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = PartsWorld(ContextTexts(ctx))
    private val studio = PhotoStudio(compose, world::settle)
    private val images = SampleImages.loader(ctx)
    private val before = Locale.getDefault()

    @After
    fun tearDown() {
        Locale.setDefault(before)
        world.close()
    }

    @Test
    fun partsEnglish() {
        val vm = world.parts().also { it.loadParts() }
        studio.show(
            "parts-en",
            language = ENGLISH,
            ready = { vm.partsState.value.parts.isNotEmpty() },
            condition = { vm.partsState.value }
        ) { PartsRoute(vm = vm, imageLoader = images) }
        studio.photo("parts-en")
    }

    @Test
    fun partsFont200() {
        val vm = world.parts().also { it.loadParts() }
        studio.show(
            "parts-font200",
            font = 2.0f,
            ready = { vm.partsState.value.parts.isNotEmpty() },
            condition = { vm.partsState.value }
        ) { PartsRoute(vm = vm, imageLoader = images) }
        studio.photo("parts-font200")
    }

    /** The figure grid grows with the font (ReadableColumns): long names fully readable. */
    @Test
    fun minifigsFont200() {
        val vm = world.figures().also { it.loadMinifigs() }
        studio.show(
            "minifigs-font200",
            font = 2.0f,
            ready = { vm.minifigsState.value.minifigs.isNotEmpty() },
            condition = { vm.minifigsState.value }
        ) { MinifigsRoute(vm = vm, imageLoader = images) }
        studio.photo("minifigs-font200")
    }

    @Test fun buildList() = buildListPhoto("build-list", PartListUiState(), 1f)

    @Test fun buildListWithContent() = buildListPhoto("build-list-content", buildListFilled, 1f)

    @Test fun buildListWithContentFont200() = buildListPhoto("build-list-content-font200", buildListFilled, 2f)

    /** Two sets, generated, with stock: colour groups, quantities and „vorhanden“ stand in the image. */
    private val buildListFilled = PartListUiState(
        sets = listOf(PlSet("75192-1", "Millennium Falcon"), PlSet("21318-1", "Baumhaus")),
        parts = listOf(
            PlPart(
                partNumber = "3001", partName = "Brick 2 x 4", colorName = "Red", colorHex = "C91A09",
                colorId = 4, quantity = 12, imageUrl = null, imageLocal = "/beispiel/teil1.png", present = 8
            ),
            PlPart(
                partNumber = "3020",
                partName = "Plate 2 x 4",
                colorName = "Light Bluish Gray",
                colorHex = "A0A5A9",
                colorId = 71,
                quantity = 30,
                imageUrl = null,
                present = 30
            ),
            PlPart(
                partNumber = "sw0001",
                partName = "Luke Skywalker",
                colorName = "",
                colorHex = null,
                quantity = 1,
                imageUrl = null,
                isFig = true,
                present = 0
            ),
        ),
        generated = true,
    ).let { it.copy(groups = buildListsGroups(it.parts)) }

    private fun buildListPhoto(name: String, uiState: PartListUiState, font: Float) {
        studio.show(name, font = font) {
            PartsListScreen(uiState, serverUrl = "", imageLoader = images, onScanBarcode = {}, onPresent = { _, _ -> })
        }
        studio.pause()
        studio.photo(name)
    }

    /** Opened from a set's detail: hint and condition, every row with its number, the file always in reach. */
    private fun setBuildListPhoto(dark: Boolean = false, device: String = "phone", font: Float = 1f) {
        val name = if (font == 1f) "set-build-list" else "set-build-list-font200"
        studio.show(name, dark = dark, device = device, font = font) {
            SetBuildListScreen(
                SetBuildListUiState("75192-1", "Millennium Falcon", Load.Data(Unit), buildListFilled.groups),
                WantedUiState(),
                object : SetBuildListActions {
                    override fun refresh() = Unit
                    override fun setPresent(key: PartialKey, present: Int) = Unit
                    override fun saveNow() = Unit
                    override fun importParts() = Unit
                },
                object : WantedActions {
                    override fun setCondition(condition: Condition?) = Unit
                    override fun create(parts: List<PlPart>) = Unit
                    override fun handled() = Unit
                },
                serverUrl = "",
                imageLoader = images,
                onBack = {},
            )
        }
        studio.pause()
        compose.onAllNodes(hasSetTextAction())[0].assertExists("a row without its number field")
        studio.photo(name, dark = dark, device = device)
    }

    @Test fun setBuildListLight() = setBuildListPhoto()

    @Test fun setBuildListDark() = setBuildListPhoto(dark = true)

    @Test fun setBuildListTablet() = setBuildListPhoto(device = "tablet")

    @Test fun setBuildListNarrow() = setBuildListPhoto(device = "narrow")

    @Test fun setBuildListFont200() = setBuildListPhoto(font = 2f)

    @Test fun addDialogPart() = addPhoto("dialog-part-add", figure = false, font = 1f)

    @Test fun dialogPartAddFont200() = addPhoto("dialog-part-add-font200", figure = false, font = 2f)

    @Test fun addDialogMinifig() = addPhoto("dialog-minifig-add", figure = true, font = 1f)

    @Test fun dialogMinifigAddFont200() = addPhoto("dialog-minifig-add-font200", figure = true, font = 2f)

    /** Opened as by hand via the add button; then the clock stops, a dialog with a text field never rests. */
    private fun addPhoto(name: String, figure: Boolean, font: Float) {
        val parts = if (figure) null else world.parts().also { it.loadParts() }
        val figures = if (figure) world.figures().also { it.loadMinifigs() } else null
        studio.show(
            name,
            font = font,
            ready = { figures?.minifigsState?.value?.minifigs?.isNotEmpty() ?: parts!!.partsState.value.parts.isNotEmpty() },
            condition = { figures?.minifigsState?.value ?: parts!!.partsState.value }
        ) {
            if (figures != null) MinifigsRoute(vm = figures, imageLoader = images) else PartsRoute(vm = parts!!, imageLoader = images)
        }
        val button = ctx.getString(if (figure) R.string.minifigs_add else R.string.parts_add)
        compose.onAllNodes((hasText(button) or hasContentDescription(button)) and hasClickAction())[0].performClick()
        studio.dialogOpening()
        studio.dialogPhoto(name, "classic", false, "phone", font)
    }

    /** Part from sets: on the tablet to the right of the list, on the phone as a sheet. */
    private fun partDetailPhoto(device: String, dark: Boolean) {
        world.paths.responses["/api/v2/parts/3001/5/sets"] = """{"success":true,
            "item":{"number":"3001","name":"Brick 2 x 4","color_id":5,"color_name":"Red","category_name":"Bricks",
                    "image_local":"/beispiel/teil1.png","total_quantity":12},
            "sets":[{"set_number":"75192-1","set_name":"Millennium Falcon","quantity":8,"image_local":"/beispiel/set1.png","owner_user_id":1},
                    {"set_number":"21318-1","set_name":"Baumhaus","quantity":4,"image_local":"/beispiel/set3.png","owner_user_id":1}]}"""
        val vm = world.parts().also { it.loadParts() }
        studio.show(
            "part-detail",
            dark = dark,
            device = device,
            ready = { vm.partsState.value.parts.isNotEmpty() },
            condition = { vm.partsState.value }
        ) {
            PartsListAndDetailRoute(vm, images, "", { _, _, _, _ -> }, {}, { _, _, _, _ -> }) { _ ->
                PartsRoute(vm = vm, imageLoader = images)
            }
        }
        compose.onNode(hasText("Stein 2 x 4", substring = true) and hasClickAction()).performClick()
        world.settle("teil-detail (offen)", { !vm.setItemState.value.fetch.loading }, { vm.setItemState.value })
        studio.pause()
        if (device == "phone") {
            studio.sheetPhoto(ctx.getString(R.string.setitem_used_in), "part-detail", "classic", dark, device)
        } else {
            studio.photo("part-detail", dark = dark, device = device)
        }
    }

    @Test fun partDetailPhone() = partDetailPhoto("phone", false)

    @Test fun partDetailPhoneDark() = partDetailPhoto("phone", true)

    @Test fun partDetailTablet() = partDetailPhoto("tablet", false)

    @Test
    fun partsEmpty() {
        world.paths.responses["/api/v2/parts"] = """{"success":true,"total":0,"parts":[]}"""
        val vm = world.parts().also { it.loadParts() }
        studio.show(
            "parts-empty",
            ready = { vm.partsState.value.let { it.partsFetch is Load.Data } },
            condition = { vm.partsState.value }
        ) { PartsRoute(vm = vm, imageLoader = images) }
        studio.pause()
        studio.photo("parts-empty")
    }

    @Test
    fun partsError() {
        studio.germanBeforeLoading()
        world.paths.codes["/api/v2/parts"] = 500
        val vm = world.parts().also { it.loadParts() }
        studio.show(
            "parts-error",
            dark = true,
            ready = { vm.partsState.value.let { it.partsFetch is Load.Failure } },
            condition = { vm.partsState.value }
        ) { PartsRoute(vm = vm, imageLoader = images) }
        studio.pause()
        studio.photo("parts-error", dark = true)
    }

    // A manually added part with two purchases: the sample data has no manual parts.
    private fun singlePartPhoto(dark: Boolean, device: String) {
        world.paths.responses["/api/v2/parts/manual"] = """{"success":true,"parts":[{"id":9,"part_number":"3001",
            "part_name":"Brick 2 x 4","color_id":5,"color_name":"Red","quantity":12,"image_local":"/beispiel/teil1.png",
            "avg_price":0.18,"avg_purchase_price":0.12}]}"""
        world.paths.responses["/api/v2/parts/3001/5/acquisitions"] = """{"success":true,"acquisitions":[
            {"id":21,"quantity":8,"purchase_price":0.96,"condition":"N","created_at":"2026-05-02T10:00:00Z"},
            {"id":22,"quantity":4,"purchase_price":0.48,"condition":"U","created_at":"2026-09-12T10:00:00Z"}],
            "totals":{"quantity":12,"amount":9.6,"average_price":0.8,"priced_rows":2}}"""
        val vm = world.purchases()
        val parts = world.parts()
        studio.show("single-part-detail", dark = dark, device = device) {
            ManualItemDetailRoute(
                vm,
                parts,
                world.figures(),
                item = PartsTarget.ManualItemDetail(ItemKind.PART, "3001", 5, "Brick 2 x 4"),
                imageLoader = images,
                onBack = {},
                onNavigateToAcqMgmt = { _, _, _, _ -> }
            )
        }
        studio.pause()
        studio.photo("single-part-detail", dark = dark, device = device)
    }

    @Test fun singlePartDetailPhone() = singlePartPhoto(false, "phone")

    @Test fun singlePartDetailTabletDark() = singlePartPhoto(true, "tablet")

    private fun minifigsPhoto(name: String, dark: Boolean, font: Float, error: Boolean) {
        val full = level(name, font)
        if (error) {
            studio.germanBeforeLoading()
            world.paths.codes["/api/v2/minifigs"] = 500
        } else {
            world.paths.responses["/api/v2/minifigs"] = """{"success":true,"figs":[]}"""
        }
        val vm = world.figures().also { it.loadMinifigs() }
        studio.show(
            full,
            dark = dark,
            font = font,
            ready = { !vm.minifigsState.value.minifigsFetch.loading },
            condition = { vm.minifigsState.value }
        ) { MinifigsRoute(vm = vm, imageLoader = images) }
        studio.pause()
        studio.photo(full, dark = dark)
    }

    @Test fun minifigsEmptyLight() = minifigsPhoto("minifigs-empty", false, 1f, error = false)

    @Test fun minifigsEmptyDark() = minifigsPhoto("minifigs-empty", true, 1f, error = false)

    @Test fun minifigsEmptyFont200() = minifigsPhoto("minifigs-empty", false, 2f, error = false)

    @Test fun minifigsErrorLight() = minifigsPhoto("minifigs-error", false, 1f, error = true)

    @Test fun minifigsErrorDark() = minifigsPhoto("minifigs-error", true, 1f, error = true)

    @Test fun minifigsErrorFont200() = minifigsPhoto("minifigs-error", false, 2f, error = true)
}
