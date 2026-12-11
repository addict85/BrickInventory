package ch.brickinventoryapp.login

import androidx.compose.runtime.Composable
import androidx.compose.ui.test.junit4.v2.createComposeRule
import ch.brickinventoryapp.login.ui.LoginForm
import ch.brickinventoryapp.login.ui.screens.LoginActions
import ch.brickinventoryapp.login.ui.screens.LoginScreen
import ch.brickinventoryapp.login.ui.screens.LoginScreenState
import ch.brickinventoryapp.login.ui.screens.SetupScreen
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.testing.driveUntil
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

/**
 * Sign-in, registration and setup in three designs, light and dark, on phone and tablet, in
 * German (de-CH). CI compares against the references in src/test/screenshots; the other variants
 * are LoginPhotoVariantsTest.
 *
 * Counter-check (measured here): primary of the light scheme in Theme.kt set to magenta →
 * verifyRoborazziDebug red, 16 of the 48 photos changed.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LoginPhotoGridTest(private val design: String, private val dark: Boolean, private val device: String) {

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}-{1}-{2}")
        fun cases(): List<Array<Any>> = listOf("classic", "brick", "stud").flatMap { d ->
            listOf(false, true).flatMap { dk -> listOf("phone", "tablet").map { g -> arrayOf<Any>(d, dk, g) } }
        }
    }

    @get:Rule
    val compose = createComposeRule()

    private val studio = PhotoStudio(compose) { name, ready, condition -> driveUntil(name, condition = condition, ready = ready) }
    private val before = Locale.getDefault()

    @After
    fun tearDown() = Locale.setDefault(before)

    private fun photo(name: String, content: @Composable () -> Unit) {
        studio.showInGrid(name, design, dark, device, { true }, { null }, content)
        studio.photo(name, design, dark, device)
    }

    @Test
    fun logIn() = photo("login") {
        LoginScreen(LoginScreenState(serverUrl = "https://brick.example.org", registrationOpen = true), object : LoginActions {})
    }

    @Test
    fun setUp() = photo(
        "setup"
    ) { SetupScreen(currentUrl = "https://brick.fritz.box", onSave = {}, addresses = NetworkAddressRules, development = false) }

    /** A saved http address from an older version: at the top the instructions for https. */
    @Test
    fun setUpLegacyStock() = photo(
        "setup-legacy"
    ) { SetupScreen(currentUrl = "http://nas:3000", onSave = {}, addresses = NetworkAddressRules, development = false) }

    @Test
    fun register() = photo("register") {
        LoginScreen(
            LoginScreenState(serverUrl = "https://brick.example.org", form = LoginForm.REGISTER, registrationOpen = true),
            object : LoginActions {}
        )
    }
}
