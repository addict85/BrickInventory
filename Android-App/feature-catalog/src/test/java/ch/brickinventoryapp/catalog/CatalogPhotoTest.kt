package ch.brickinventoryapp.catalog

import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.catalog.ui.CatalogUiState
import ch.brickinventoryapp.catalog.ui.screens.CatalogDetailActions
import ch.brickinventoryapp.catalog.ui.screens.CatalogDetailScreen
import ch.brickinventoryapp.catalog.ui.screens.CatalogScreen
import ch.brickinventoryapp.catalog.ui.viewmodel.CatalogActions
import ch.brickinventoryapp.model.domain.BrickLinkView
import ch.brickinventoryapp.model.domain.CatalogDetailView
import ch.brickinventoryapp.model.domain.CatalogSetView
import ch.brickinventoryapp.model.domain.CatalogSort
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.ListAndDetail
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.ui.testing.driveUntil
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

/**
 * The catalog as a grid of tiles, empty and failed, and a set's catalog detail, on phone and
 * tablet and at 200 %, with fixed data in German (de-CH).
 *
 * Counter-check: a colour changed in Theme.kt → verifyRoborazziDebug red (measured on LoginPhotoGridTest).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CatalogPhotoTest {

    @get:Rule
    val compose = createComposeRule()

    private val studio = PhotoStudio(compose) { name, ready, condition -> driveUntil(name, condition = condition, ready = ready) }
    private val images = SampleImages.loader(ApplicationProvider.getApplicationContext())
    private val before = Locale.getDefault()

    @After
    fun tearDown() = Locale.setDefault(before)

    private val catalogDetail = CatalogDetailView(
        setNumber = "10305-1", name = "Lion Knights' Castle", year = 2022, themeId = 721, themeName = "Icons",
        numParts = 4514, imageLocal = "/beispiel/set1.png", minifigs = 22,
        bricklink = BrickLinkView(
            number = "10305-1",
            url = "https://www.bricklink.com/v2/catalog/catalogitem.page?S=10305-1"
        )
    )

    private fun catalogDetailPhoto(dark: Boolean, device: String, font: Float = 1f, name: String = "catalog-detail") {
        studio.show(name, dark = dark, device = device, font = font) {
            CatalogDetailScreen(
                setNumber = "10305-1",
                loaded = Load.Data(catalogDetail),
                imageLoader = images,
                serverUrl = "",
                actions = object : CatalogDetailActions {},
                addresses = NetworkAddressRules
            )
        }
        studio.pause()
        studio.photo(name, dark = dark, device = device)
    }

    @Test fun catalogDetailPhone() = catalogDetailPhoto(false, "phone")

    /** Both actions below each other and fully readable, also at 200 %. */
    @Test fun catalogDetailFont200() = catalogDetailPhoto(false, "phone", 2f, "catalog-detail-font200")

    @Test fun catalogDetailTabletDark() = catalogDetailPhoto(true, "tablet")

    private val catalogSets = (1..6).map { i ->
        CatalogSetView(
            setNumber = "1030$i-1",
            name = "Beispielset $i",
            year = 2020 + i,
            numParts = 500 * i,
            imageLocal = "/beispiel/set${(i - 1) % 3 + 1}.png",
            owned = i == 2,
            ownedQuantity = if (i == 2) 2 else 0
        )
    }

    private object NoCatalogActions : CatalogActions {
        override fun loadCatalogMeta() = Unit
        override fun loadCatalogSets() = Unit
        override fun catalogVisible(firstPage: Int, lastPage: Int) = Unit
        override fun scrollCatalogTo(number: Int) = Unit
        override fun catalogScrollConsumed() = Unit
        override fun setCatalogQuery(q: String) = Unit
        override fun setCatalogTheme(themeId: Int?) = Unit
        override fun setCatalogYear(year: Int?) = Unit
        override fun setCatalogSort(sort: CatalogSort) = Unit
    }

    private fun catalogPhoto(
        dark: Boolean,
        device: String,
        name: String = "catalog",
        font: Float = 1f,
        uiState: CatalogUiState = CatalogUiState(loadedPages = mapOf(1 to catalogSets), total = catalogSets.size),
    ) {
        studio.show(name, dark = dark, device = device, font = font) {
            CatalogScreen(uiState, serverUrl = "", catalog = NoCatalogActions, imageLoader = images, onSetClick = {}, onAddClick = {})
        }
        studio.pause()
        studio.photo(name, dark = dark, device = device)
    }

    @Test fun catalogPhone() = catalogPhoto(false, "phone")

    @Test fun catalogTabletDark() = catalogPhoto(true, "tablet")

    @Test fun catalogFont200() = catalogPhoto(false, "phone", "catalog-font200", 2f)

    @Test fun catalogEmpty() = catalogPhoto(false, "phone", "catalog-empty", uiState = CatalogUiState())

    /** On a tablet the list stays to the left of the detail, as CatalogGraph lays them out. */
    @Test
    fun catalogWithDetailTablet() {
        val uiState = CatalogUiState(loadedPages = mapOf(1 to catalogSets), total = catalogSets.size)
        studio.show("catalog-with-detail", device = "tablet") {
            ListAndDetail(
                onCloseDetail = {},
                list = {
                    CatalogScreen(
                        uiState,
                        serverUrl = "",
                        catalog = NoCatalogActions,
                        imageLoader = images,
                        onSetClick = {},
                        onAddClick = {},
                    )
                },
                detail = {
                    CatalogDetailScreen(
                        setNumber = "10305-1",
                        loaded = Load.Data(catalogDetail),
                        imageLoader = images,
                        serverUrl = "",
                        actions = object : CatalogDetailActions {},
                        addresses = NetworkAddressRules
                    )
                },
            )
        }
        studio.pause()
        studio.photo("catalog-with-detail", device = "tablet")
    }

    @Test fun catalogError() = catalogPhoto(
        true,
        "phone",
        "catalog-error",
        uiState = CatalogUiState(fetch = Load.Failure(ErrorClass.SERVER, Message.Resource(R.string.err_server, listOf(500))))
    )
}
