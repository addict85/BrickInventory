package ch.brickinventoryapp.login.ui.screens

import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.Preview
import ch.brickinventoryapp.login.ui.LoginForm
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.preview.PreviewAddressRules
import ch.brickinventoryapp.ui.preview.PreviewFrame
import ch.brickinventoryapp.ui.preview.previewActions
import ch.brickinventoryapp.uistate.Operation

// Sign-in and setup in their main states; Roborazzi photographs every preview
// (build-logic, PreviewScreenshotConvention).

private const val SERVER = "https://brick.example.org"

@Preview(name = "login", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Preview(name = "login-fr", widthDp = 411, heightDp = 891, locale = "fr-rCH")
@Preview(name = "login-it", widthDp = 411, heightDp = 891, locale = "it-rCH")
@Composable
private fun LoginPreview() = PreviewFrame {
    LoginScreen(LoginScreenState(serverUrl = SERVER, registrationOpen = true), previewActions<LoginActions>())
}

@Preview(name = "login-running", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun LoginRunningPreview() = PreviewFrame {
    LoginScreen(LoginScreenState(serverUrl = SERVER, login = Operation.Running), previewActions<LoginActions>())
}

@Preview(name = "login-error", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun LoginErrorPreview() = PreviewFrame(dark = true) {
    LoginScreen(
        LoginScreenState(serverUrl = SERVER, codeNeeded = true, login = Operation.Failed(Message.Resource(R.string.login_refused))),
        previewActions<LoginActions>(),
    )
}

@Preview(name = "register", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun RegisterPreview() = PreviewFrame {
    LoginScreen(
        LoginScreenState(serverUrl = SERVER, form = LoginForm.REGISTER, registrationOpen = true),
        previewActions<LoginActions>()
    )
}

@Preview(name = "setup", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Preview(name = "setup-fr", widthDp = 411, heightDp = 891, locale = "fr-rCH")
@Preview(name = "setup-it", widthDp = 411, heightDp = 891, locale = "it-rCH")
@Preview(name = "setup-fr-font200", widthDp = 411, heightDp = 891, locale = "fr-rCH", fontScale = 2f)
@Composable
private fun SetupPreview() = PreviewFrame {
    SetupScreen(currentUrl = "", onSave = {}, addresses = PreviewAddressRules, development = false)
}

@Preview(name = "setup-legacy-http", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun SetupLegacyPreview() = PreviewFrame {
    SetupScreen(currentUrl = "http://nas:3000", onSave = {}, addresses = PreviewAddressRules, development = false)
}
