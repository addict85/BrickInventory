package ch.brickinventoryapp.login

import android.content.Context
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.login.ui.LoginForm
import ch.brickinventoryapp.login.ui.screens.LoginActions
import ch.brickinventoryapp.login.ui.screens.LoginScreen
import ch.brickinventoryapp.login.ui.screens.LoginScreenState
import ch.brickinventoryapp.login.ui.screens.SetupScreen
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.testing.PhotoStudio.Companion.level
import ch.brickinventoryapp.ui.testing.driveUntil
import ch.brickinventoryapp.uistate.Operation
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

/**
 * What LoginPhotoGridTest does not cover, once each: font 130 % and 200 %, landscape, the passkey
 * button, the second stage with a code and the QR scanner of the setup without a camera.
 *
 * Counter-check: a colour changed in Theme.kt → verifyRoborazziDebug red (measured on LoginPhotoGridTest).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LoginPhotoVariantsTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val studio = PhotoStudio(compose) { name, ready, condition -> driveUntil(name, condition = condition, ready = ready) }
    private val before = Locale.getDefault()

    @After
    fun tearDown() = Locale.setDefault(before)

    private fun loginPhoto(name: String, form: LoginForm = LoginForm.LOGIN, device: String = "phone", font: Float = 1f) {
        studio.show(name, device = device, font = font) {
            LoginScreen(
                LoginScreenState(serverUrl = "https://brick.example.org", form = form, registrationOpen = true),
                object : LoginActions {}
            )
        }
        studio.photo(name, device = device)
    }

    @Test fun loginFont130() = loginPhoto("login-font130", font = 1.3f)

    @Test fun loginFont200() = loginPhoto("login-font200", font = 2.0f)

    @Test fun loginAcross() = loginPhoto("login", device = "landscape")

    @Test fun registerFont200() = loginPhoto("register-font200", LoginForm.REGISTER, font = 2f)

    @Test
    fun setUpAcross() {
        // With the language button: the only golden that shows it, the grid stays without.
        studio.show("setup", device = "landscape") {
            SetupScreen(
                currentUrl = "https://brick.fritz.box",
                onSave = {},
                development = false,
                onLanguage = {},
                addresses = NetworkAddressRules
            )
        }
        studio.photo("setup", device = "landscape")
    }

    /** Sign in with the passkey button; with [code] the refusal with the code field opened and „Passkey statt Code“. */
    private fun loginPasskeyPhoto(code: Boolean, dark: Boolean, font: Float) {
        val name = level(if (code) "login-code" else "login-passkey", font)
        studio.show(name, dark = dark, font = font) {
            LoginScreen(
                LoginScreenState(
                    serverUrl = "https://brick.example.org",
                    codeNeeded = code,
                    registrationOpen = true,
                    login = if (code) Operation.Failed(Message.Resource(R.string.login_refused)) else Operation.Done,
                    passkeyInsteadOfCode = code
                ),
                object : LoginActions {
                    override val offersPasskey get() = true
                },
            )
        }
        if (code) {
            compose.onNodeWithText(ctx.getString(R.string.login_have_code)).performScrollTo().performClick()
            compose.waitForIdle()
        }
        studio.pause()
        studio.photo(name, dark = dark)
    }

    @Test fun loginPasskeyLight() = loginPasskeyPhoto(false, false, 1f)

    @Test fun loginPasskeyDark() = loginPasskeyPhoto(false, true, 1f)

    @Test fun loginPasskeyFont200() = loginPasskeyPhoto(false, false, 2f)

    @Test fun loginCodeLight() = loginPasskeyPhoto(true, false, 1f)

    @Test fun loginCodeDark() = loginPasskeyPhoto(true, true, 1f)

    @Test fun loginCodeFont200() = loginPasskeyPhoto(true, false, 2f)

    /** The QR scanner during setup without a camera: Robolectric grants no permission, the hint stands there. */
    private fun setUpQrPhoto(dark: Boolean, font: Float, device: String = "phone") {
        val name = level("setup-qr", font)
        studio.show(name, dark = dark, font = font, device = device) {
            SetupScreen(currentUrl = "", onSave = {}, development = false, addresses = NetworkAddressRules)
        }
        compose.onNodeWithText(ctx.getString(R.string.setup_scan_qr)).performScrollTo().performClick()
        compose.waitForIdle()
        studio.pause()
        studio.photo(name, dark = dark, device = device)
    }

    @Test fun setUpQrLight() = setUpQrPhoto(false, 1f)

    @Test fun setUpQrTablet() = setUpQrPhoto(false, 1f, "tablet")

    @Test fun setUpQrDark() = setUpQrPhoto(true, 1f)

    @Test fun setUpQrFont200() = setUpQrPhoto(false, 2f)
}
