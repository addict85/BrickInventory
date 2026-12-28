package ch.brickinventoryapp.management.ui.screens

import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.Preview
import ch.brickinventoryapp.dataapi.device.PrewarmNetwork
import ch.brickinventoryapp.management.ui.ManagementUiState
import ch.brickinventoryapp.management.ui.viewmodel.BackgroundUiState
import ch.brickinventoryapp.management.ui.viewmodel.MonitoringActions
import ch.brickinventoryapp.management.ui.viewmodel.MonitoringUiState
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.preview.PreviewFrame
import ch.brickinventoryapp.ui.preview.previewActions
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load

// The management page in its main states; Roborazzi photographs every preview
// (build-logic, PreviewScreenshotConvention).

private val events = CacheEvents({}, {}, { _, _ -> }, {}, {}, {}, { _, _, _ -> })

@Composable
private fun Monitoring(mon: MonitoringUiState, background: BackgroundUiState = BackgroundUiState()) = MonitoringScreen(
    MonitoringState(
        mon,
        background,
        ManagementUiState(),
        PrewarmNetwork.entries.associateWith { it == PrewarmNetwork.WIFI },
        Design.CLASSIC,
        storeBytes = 12_345_678L
    ),
    previewActions<MonitoringActions>(),
    events,
)

@Preview(name = "monitoring", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Preview(name = "monitoring-fr", widthDp = 411, heightDp = 891, locale = "fr-rCH")
@Preview(name = "monitoring-font200", widthDp = 411, heightDp = 891, locale = "de-rCH", fontScale = 2f)
@Preview(name = "monitoring-it", widthDp = 411, heightDp = 891, locale = "it-rCH")
@Composable
private fun MonitoringPreview() = PreviewFrame { Monitoring(MonitoringUiState()) }

@Preview(name = "monitoring-loading", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun MonitoringLoadingPreview() = PreviewFrame {
    Monitoring(MonitoringUiState(settingsFetch = Load.Loading), BackgroundUiState(fetch = Load.Loading))
}

@Preview(name = "monitoring-error", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun MonitoringErrorPreview() = PreviewFrame(dark = true) {
    val error = Load.Failure(ErrorClass.SERVER, Message.Resource(R.string.err_server, listOf(500)))
    Monitoring(MonitoringUiState(settingsFetch = error), BackgroundUiState(fetch = error))
}
