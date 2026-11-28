package ch.brickinventoryapp.account

import androidx.compose.runtime.Composable
import androidx.compose.ui.test.junit4.v2.createComposeRule
import ch.brickinventoryapp.account.ui.AccountUiState
import ch.brickinventoryapp.account.ui.SecondFactorUiState
import ch.brickinventoryapp.account.ui.screens.SecondFactorRequiredMask
import ch.brickinventoryapp.account.ui.screens.StartPasswordMask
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
 * The mandatory forms (start password, second factor) are dead ends until the end — hence in
 * every design, light and dark, on phone and tablet. The other account photos are
 * AccountPhotoVariantsTest.
 *
 * Counter-check: a colour changed in Theme.kt → verifyRoborazziDebug red (measured on LoginPhotoGridTest).
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AccountPhotoGridTest(private val design: String, private val dark: Boolean, private val device: String) {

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
    fun startPassword() = photo("start-password") { StartPasswordMask(AccountUiState(), { _, _, _ -> }, {}) }

    @Test
    fun secondFactor() = photo("second-factor") { SecondFactorRequiredMask(SecondFactorUiState(active = false), {}, {}, {}, {}) }
}
