package ch.brickinventoryapp.parts.ui.screens

import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.Preview
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.parts.ui.MinifigsUiState
import ch.brickinventoryapp.parts.ui.PartListUiState
import ch.brickinventoryapp.parts.ui.PartsSessionUiState
import ch.brickinventoryapp.parts.ui.PartsUiState
import ch.brickinventoryapp.parts.ui.PlSet
import ch.brickinventoryapp.parts.ui.viewmodel.FiguresActions
import ch.brickinventoryapp.parts.ui.viewmodel.PartsActions
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.preview.PreviewFrame
import ch.brickinventoryapp.ui.preview.previewActions
import ch.brickinventoryapp.ui.preview.previewImageLoader
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load

// Parts, minifigures and the build list in their main states; Roborazzi photographs
// every preview (build-logic, PreviewScreenshotConvention).

private val parts = listOf(
    PartView("3001", partName = "Brick 2 x 4", colorId = 5, colorName = "Red", colorHex = "C91A09", totalQuantity = 48),
    PartView("3020", partName = "Plate 2 x 4", colorId = 1, colorName = "Blue", colorHex = "0055BF", totalQuantity = 12),
    PartView(
        "3062b",
        partName = "Brick Round 1 x 1",
        colorId = 14,
        colorName = "Yellow",
        colorHex = "F2CD37",
        totalQuantity = 3,
        isSpare = true
    ),
)

private val figures = listOf(
    FigureView("sw0001a", figName = "Battle Droid", quantity = 3),
    FigureView("cas432", figName = "Lion Knight", quantity = 2),
)

@Composable
private fun Parts(state: PartsUiState) = PartsScreen(
    PartsState(PartsSessionUiState(), ScopeUiState(), state, StorageUiState()),
    previewActions<PartsActions>(),
    previewImageLoader(),
)

@Preview(name = "parts", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Preview(name = "parts-fr", widthDp = 411, heightDp = 891, locale = "fr-rCH")
@Preview(name = "parts-it", widthDp = 411, heightDp = 891, locale = "it-rCH")
@Composable
private fun PartsPreview() = PreviewFrame { Parts(PartsUiState(parts = parts, partsTotal = parts.size)) }

@Preview(name = "parts-empty", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun PartsEmptyPreview() = PreviewFrame { Parts(PartsUiState()) }

@Preview(name = "parts-loading", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun PartsLoadingPreview() = PreviewFrame { Parts(PartsUiState(partsFetch = Load.Loads)) }

@Preview(name = "parts-error", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun PartsErrorPreview() = PreviewFrame(dark = true) {
    Parts(PartsUiState(partsFetch = Load.Failure(ErrorClass.SERVER, Message.Resource(R.string.err_server, listOf(500)))))
}

@Composable
private fun Figures(state: MinifigsUiState) = MinifigsScreen(
    FiguresState(PartsSessionUiState(), ScopeUiState(), state, StorageUiState()),
    previewActions<FiguresActions>(),
    previewImageLoader(),
)

@Preview(name = "minifigs", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun MinifigsPreview() = PreviewFrame { Figures(MinifigsUiState(minifigs = figures)) }

@Preview(name = "minifigs-empty", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun MinifigsEmptyPreview() = PreviewFrame { Figures(MinifigsUiState()) }

@Preview(name = "minifigs-error", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun MinifigsErrorPreview() = PreviewFrame {
    Figures(MinifigsUiState(minifigsFetch = Load.Failure(ErrorClass.OFFLINE, Message.Text("Keine Verbindung zum Server"))))
}

@Preview(name = "build-list", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun BuildListPreview() = PreviewFrame {
    PartsListScreen(
        PartListUiState(sets = listOf(PlSet("10305-1", "Lion Knights' Castle"), PlSet("21318-1", "Tree House"))),
        serverUrl = "",
        imageLoader = previewImageLoader(),
        onScanBarcode = {}
    )
}

@Preview(name = "build-list-empty", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun BuildListEmptyPreview() = PreviewFrame {
    PartsListScreen(PartListUiState(), serverUrl = "", imageLoader = previewImageLoader(), onScanBarcode = {})
}
