package ch.brickinventoryapp.catalog.ui.screens

import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.Preview
import ch.brickinventoryapp.catalog.ui.CatalogUiState
import ch.brickinventoryapp.catalog.ui.viewmodel.CatalogActions
import ch.brickinventoryapp.model.domain.CatalogDetailView
import ch.brickinventoryapp.model.domain.CatalogSetView
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.preview.PreviewAddressRules
import ch.brickinventoryapp.ui.preview.PreviewFrame
import ch.brickinventoryapp.ui.preview.previewActions
import ch.brickinventoryapp.ui.preview.previewImageLoader
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load

// The catalog list and detail in their main states; Roborazzi photographs every preview
// (build-logic, PreviewScreenshotConvention).

private val sets = (1..6).map { i ->
    CatalogSetView(
        setNumber = "1030$i-1",
        name = "Beispielset $i",
        year = 2020 + i,
        numParts = 500 * i,
        owned = i == 2,
        ownedQuantity = if (i == 2) 2 else 0
    )
}

private val detail = CatalogDetailView(
    setNumber = "10305-1",
    name = "Lion Knights' Castle",
    year = 2022,
    themeId = 721,
    themeName = "Icons",
    numParts = 4514,
    minifigs = 22
)

@Composable
private fun Catalog(state: CatalogUiState) = CatalogScreen(
    state,
    serverUrl = "",
    catalog = previewActions<CatalogActions>(),
    imageLoader = previewImageLoader(),
    onSetClick = {}
)

@Preview(name = "catalog", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Preview(name = "catalog-fr", widthDp = 411, heightDp = 891, locale = "fr-rCH")
@Preview(name = "catalog-it", widthDp = 411, heightDp = 891, locale = "it-rCH")
@Composable
private fun CatalogPreview() = PreviewFrame {
    Catalog(CatalogUiState(loadedPages = mapOf(1 to sets), total = sets.size))
}

@Preview(name = "catalog-empty", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun CatalogEmptyPreview() = PreviewFrame { Catalog(CatalogUiState()) }

@Preview(name = "catalog-loading", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun CatalogLoadingPreview() = PreviewFrame { Catalog(CatalogUiState(fetch = Load.Loading)) }

@Preview(name = "catalog-error", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun CatalogErrorPreview() = PreviewFrame(dark = true) {
    Catalog(CatalogUiState(fetch = Load.Failure(ErrorClass.SERVER, Message.Resource(R.string.err_server, listOf(500)))))
}

@Composable
private fun Detail(loaded: Load<CatalogDetailView>) = CatalogDetailScreen(
    setNumber = detail.setNumber,
    loaded = loaded,
    addresses = PreviewAddressRules,
    imageLoader = previewImageLoader(),
    serverUrl = "",
    actions = object : CatalogDetailActions {}
)

@Preview(name = "catalog-detail", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun CatalogDetailPreview() = PreviewFrame { Detail(Load.Data(detail)) }

@Preview(name = "catalog-detail-loading", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun CatalogDetailLoadingPreview() = PreviewFrame { Detail(Load.Loading) }

@Preview(name = "catalog-detail-offline", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun CatalogDetailErrorPreview() = PreviewFrame {
    Detail(Load.Failure(ErrorClass.OFFLINE, Message.Text("Keine Verbindung zum Server")))
}

@Preview(name = "catalog-detail-offline-tablet", widthDp = 1280, heightDp = 800, locale = "de-rCH")
@Composable
private fun CatalogDetailErrorTabletPreview() = PreviewFrame {
    Detail(Load.Failure(ErrorClass.OFFLINE, Message.Text("Keine Verbindung zum Server")))
}
