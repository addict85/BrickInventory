package ch.brickinventoryapp.collection

import android.content.res.Configuration
import androidx.activity.ComponentActivity
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import ch.brickinventoryapp.collection.ui.screens.ScanStatus
import ch.brickinventoryapp.collection.ui.screens.rememberScanStatus
import ch.brickinventoryapp.collection.ui.screens.text
import ch.brickinventoryapp.resources.R
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.Locale

/**
 * The scanner keeps its status as data across recreation and words it only when drawn, so a
 * screen restored after a language switch speaks the new language.
 *
 * Counter-check (seen red 06.12.2026): rememberScanStatus() with plain remember instead of
 * rememberSaveable → red “a found number survives recreation …” (back to Ready).
 */
@RunWith(RobolectricTestRunner::class)
class ScanStatusTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Composable
    private fun InLanguage(tag: String, content: @Composable () -> Unit) {
        val config = Configuration(LocalConfiguration.current).apply { setLocale(Locale.forLanguageTag(tag)) }
        val context = LocalContext.current.createConfigurationContext(config)
        CompositionLocalProvider(
            LocalContext provides context,
            LocalConfiguration provides config,
            LocalResources provides context.resources,
            content = content
        )
    }

    private fun sentence(tag: String, id: Int, vararg args: Any): String {
        val config = Configuration(compose.activity.resources.configuration).apply { setLocale(Locale.forLanguageTag(tag)) }
        return compose.activity.createConfigurationContext(config).getString(id, *args)
    }

    @Test
    fun `a found number survives recreation and is worded in the current language`() {
        val restore = StateRestorationTester(compose)
        var language by mutableStateOf("de")
        lateinit var status: MutableState<ScanStatus>
        restore.setContent {
            InLanguage(language) {
                status = rememberScanStatus()
                Text(status.value.text())
            }
        }
        status.value = ScanStatus.Detected("75192")
        compose.onNodeWithText(sentence("de", R.string.scanner_hint_detected, "75192")).assertExists()

        language = "en"
        restore.emulateSavedInstanceStateRestore()

        assertEquals(ScanStatus.Detected("75192"), status.value)
        compose.onNodeWithText(sentence("en", R.string.scanner_hint_detected, "75192")).assertExists()
    }
}
