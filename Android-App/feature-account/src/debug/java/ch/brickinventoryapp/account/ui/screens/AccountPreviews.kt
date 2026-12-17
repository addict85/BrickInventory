package ch.brickinventoryapp.account.ui.screens

import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.tooling.preview.Preview
import ch.brickinventoryapp.account.ui.AccountUiState
import ch.brickinventoryapp.account.ui.SecondFactorUiState
import ch.brickinventoryapp.account.ui.TrashUiState
import ch.brickinventoryapp.account.ui.viewmodel.SettingsActions
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.TrashItemView
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.viewmodel.AppearanceActions
import ch.brickinventoryapp.ui.preview.PreviewFrame
import ch.brickinventoryapp.ui.preview.previewActions
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.Operation
import java.time.Instant

// Settings and the two mandatory forms in their main states; Roborazzi photographs
// every preview (build-logic, PreviewScreenshotConvention).

@Composable
private fun Settings() = SettingsScreen(
    uiState = SettingsState(
        AppUiState(serverUrl = "https://brick.example.org", isLoggedIn = true),
        "system",
        Design.CLASSIC,
        systemColors = false,
        hidePreview = false,
        widgetValues = false,
        userCa = false
    ),
    actions = previewActions<SettingsActions>(),
    appearance = previewActions<AppearanceActions>(),
    exits = previewActions<SettingsExits>(),
    scrollState = rememberScrollState(),
)

@Preview(name = "settings", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Preview(name = "settings-fr", widthDp = 411, heightDp = 891, locale = "fr-rCH")
@Preview(name = "settings-it", widthDp = 411, heightDp = 891, locale = "it-rCH")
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
    StartPasswordMask(
        AccountUiState(save = Operation.Failed(Message.Text("Das aktuelle Passwort stimmt nicht"))),
        { _, _, _ -> },
        {}
    )
}

@Preview(name = "second-factor", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun SecondFactorPreview() = PreviewFrame {
    SecondFactorRequiredMask(SecondFactorUiState(active = false), {}, {}, {}, {})
}

private val TRASH = listOf(
    TrashItemView(5, ItemKind.SET, "75192-1", "Millennium Falcon", 1, Instant.parse("2026-12-20T10:00:00Z")),
    TrashItemView(7, ItemKind.PART, "3001", "Brick 2 x 4", 12, Instant.parse("2026-12-21T10:00:00Z")),
    TrashItemView(9, ItemKind.FIG, "sw0001a", "Battle Droid", 2, Instant.parse("2026-12-28T10:00:00Z")),
)

@Preview(name = "trash", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun TrashPreview() = PreviewFrame {
    TrashPage(TrashUiState(fetch = Load.Data(Unit), entries = TRASH), {}, remember { SnackbarHostState() }, {})
}

@Preview(name = "trash-empty", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun TrashEmptyPreview() = PreviewFrame(dark = true) {
    TrashPage(TrashUiState(fetch = Load.Data(Unit)), {}, remember { SnackbarHostState() }, {})
}
