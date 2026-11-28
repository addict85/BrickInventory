package ch.brickinventoryapp.account.ui.screens

import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.Preview
import ch.brickinventoryapp.account.ui.AccountUiState
import ch.brickinventoryapp.account.ui.SecondFactorUiState
import ch.brickinventoryapp.account.ui.viewmodel.SettingsActions
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.session.AppUiState
import ch.brickinventoryapp.state.ui.viewmodel.AppearanceActions
import ch.brickinventoryapp.ui.preview.PreviewFrame
import ch.brickinventoryapp.ui.preview.previewActions
import ch.brickinventoryapp.uistate.Operation

// Settings and the two mandatory forms in their main states; Roborazzi photographs
// every preview (build-logic, PreviewScreenshotConvention).

@Composable
private fun Settings() = SettingsScreen(
    condition = SettingsState(AppUiState(serverUrl = "https://brick.example.org", isLoggedIn = true),
        "system", Design.CLASSIC, systemColors = false, hidePreview = false, widgetValues = false, userCa = false),
    actions = previewActions<SettingsActions>(), appearance = previewActions<AppearanceActions>(),
    exits = previewActions<SettingsExits>(), scrollState = rememberScrollState(),
)

@Preview(name = "settings", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun SettingsPreview() = PreviewFrame { Settings() }

@Preview(name = "settings-dark", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun SettingsDarkPreview() = PreviewFrame(dark = true) { Settings() }

@Preview(name = "start-password", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun StartPasswordPreview() = PreviewFrame { StartPasswordMask(AccountUiState(), { _, _, _ -> }, {}) }

@Preview(name = "start-password-error", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun StartPasswordErrorPreview() = PreviewFrame {
    StartPasswordMask(AccountUiState(save = Operation.Failed(Message.Text("Das aktuelle Passwort stimmt nicht"))),
        { _, _, _ -> }, {})
}

@Preview(name = "second-factor", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun SecondFactorPreview() = PreviewFrame {
    SecondFactorRequiredMask(SecondFactorUiState(active = false), {}, {}, {}, {})
}
