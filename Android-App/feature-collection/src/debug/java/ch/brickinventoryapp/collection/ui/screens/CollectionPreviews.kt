package ch.brickinventoryapp.collection.ui.screens

import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.Preview
import ch.brickinventoryapp.collection.ui.BarcodeUiState
import ch.brickinventoryapp.collection.ui.GalleryUiState
import ch.brickinventoryapp.collection.ui.WantedItemDetailUiState
import ch.brickinventoryapp.collection.ui.WantedUiState
import ch.brickinventoryapp.collection.ui.viewmodel.ComparisonActions
import ch.brickinventoryapp.collection.ui.viewmodel.ComparisonUiState
import ch.brickinventoryapp.collection.ui.viewmodel.WantedListActions
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.preview.PreviewAddressRules
import ch.brickinventoryapp.ui.preview.PreviewFrame
import ch.brickinventoryapp.ui.preview.previewActions
import ch.brickinventoryapp.ui.preview.previewImageLoader
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load

// Gallery, watchlist and price comparison in their main states; Roborazzi photographs
// every preview (build-logic, PreviewScreenshotConvention).

private val app = AppUiState(isLoggedIn = true, currency = CurrencyCode("CHF"))

private val sets = listOf(
    SetView(
        "10305-1",
        name = "Lion Knights' Castle",
        year = 2022,
        theme = "Icons",
        pieces = 4514,
        minifigs = 22,
        condition = Condition.NEW,
        avgPurchasePrice = Money.fromText("349.90")
    ),
    SetView(
        "42115-1",
        name = "Lamborghini Sián FKP 37",
        year = 2020,
        theme = "Technic",
        pieces = 3696,
        condition = Condition.USED,
        quantity = 2
    ),
    SetView("21318-1", name = "Tree House", year = 2019, theme = "Ideas", pieces = 3036, minifigs = 4),
)

private val events = GalleryEvents({}, {}, {}, {}, {}, {}, {}, {})

@Composable
private fun Gallery(gallery: GalleryUiState) = GalleryScreen(
    GalleryState(app, ScopeUiState(), gallery, emptyMap(), BarcodeUiState(), StorageUiState()),
    events,
    previewImageLoader(),
    onScanBarcode = {},
    onSetClick = {},
)

@Preview(name = "gallery", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Preview(name = "gallery-fr", widthDp = 411, heightDp = 891, locale = "fr-rCH")
@Preview(name = "gallery-it", widthDp = 411, heightDp = 891, locale = "it-rCH")
@Composable
private fun GalleryPreview() = PreviewFrame {
    Gallery(
        GalleryUiState(
            sets = sets,
            galleryTotal = sets.size,
            stats = MetricsView(totalSets = 3, totalQuantity = 4, totalInstructions = 0, totalParts = 11246, totalMinifigs = 26)
        )
    )
}

@Preview(name = "gallery-empty", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun GalleryEmptyPreview() = PreviewFrame { Gallery(GalleryUiState()) }

@Preview(name = "gallery-loading", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun GalleryLoadingPreview() = PreviewFrame { Gallery(GalleryUiState(fetch = Load.Loading)) }

@Preview(name = "gallery-error", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun GalleryErrorPreview() = PreviewFrame(dark = true) {
    Gallery(GalleryUiState(fetch = Load.Failure(ErrorClass.SERVER, Message.Resource(R.string.err_server, listOf(500)))))
}

private val wanted = listOf(
    WantedItemView(
        "75313-1",
        name = "AT-AT",
        year = 2021,
        numParts = 6785,
        marketPrice = Money.fromText("799.00"),
        currency = CurrencyCode("CHF")
    ),
    WantedItemView(
        "10497-1",
        condition = Condition.USED,
        name = "Galaxy Explorer",
        year = 2022,
        numParts = 1254,
        currency = CurrencyCode("CHF"),
        owned = true
    ),
)

@Composable
private fun Wanted(list: WantedUiState) = WantedListScreen(
    WantedListState(app, ScopeUiState(), list, WantedItemDetailUiState(), StorageUiState()),
    previewActions<WantedListActions>(),
    previewImageLoader(),
    onScan = {},
    onOpen = { _, _ -> },
)

@Preview(name = "wanted-list", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun WantedPreview() = PreviewFrame { Wanted(WantedUiState(wantedItem = wanted)) }

@Preview(name = "wanted-list-empty", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun WantedEmptyPreview() = PreviewFrame { Wanted(WantedUiState()) }

@Preview(name = "wanted-list-loading", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun WantedLoadingPreview() = PreviewFrame { Wanted(WantedUiState(fetch = Load.Loading)) }

@Preview(name = "wanted-list-offline", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun WantedErrorPreview() = PreviewFrame {
    Wanted(WantedUiState(fetch = Load.Failure(ErrorClass.OFFLINE, Message.Text("Keine Verbindung zum Server"))))
}

@Preview(name = "comparison", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun ComparisonPreview() = PreviewFrame {
    ComparisonScreen(
        ComparisonUiState(),
        previewActions<ComparisonActions>(),
        PreviewAddressRules
    )
}
