package ch.brickinventoryapp.app

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.catalog.ui.screens.CatalogDetailActions
import ch.brickinventoryapp.catalog.ui.screens.CatalogDetailScreen
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.LocalAddressRules
import ch.brickinventoryapp.ui.screens.CameraPermissionHint
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.Locale

/**
 * Where the app could load forever or show a dead button, a reason and a
 * way forward are shown: catalog detail in error, camera permanently denied.
 *
 * Counter-checks (patches under counter-checks/, measured only in CI — Robolectric):
 *   catalog-detail-loads-forever      detail without error branch, only the spinner → red “if the catalog detail fails, the reason …”
 *   camera-hint-without-way        hint shows only „Erlauben“ despite the block → red “if the camera is permanently …”
 *   camera-hint-without-purpose      hint without purpose and without typing → red “if the camera is missing, the hint …”
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class ErrorHintsTest {

    @get:Rule
    val compose = createComposeRule()

    private val before = Locale.getDefault()
    private val ctx: Context = ApplicationProvider.getApplicationContext()

    init { Locale.setDefault(Locale.forLanguageTag("de-CH")) }

    @After
    fun tearDown() = Locale.setDefault(before)

    private fun show(content: @Composable () -> Unit) {
        compose.setContent { CompositionLocalProvider(LocalAddressRules provides NetworkAddressRules) {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                Surface(color = MaterialTheme.colorScheme.background) { content() }
            }
         } }
        compose.waitForIdle()
    }

    @Test
    fun `if the catalog detail fails, the reason with Retry is shown instead of the spinner`() {
        val loaded = mutableListOf<String>()
        show {
            CatalogDetailScreen(setNumber = "10305-1", loaded = Load.Failure(ErrorClass.SERVER, Message.Text("Server antwortet mit 503")), imageLoader = SampleImages.loader(ctx), serverUrl = "",
                actions = object : CatalogDetailActions {
                    override fun load(setNumber: String) { loaded += setNumber }
                })
        }
        compose.onNodeWithText(ctx.getString(R.string.error_server_title)).fetchSemanticsNode("Keine Überschrift der Fehlerklasse")
        compose.onNodeWithText("Server antwortet mit 503").fetchSemanticsNode("Der Grund fehlt")
        compose.onAllNodesWithContentDescription(ctx.getString(R.string.common_loading)).fetchSemanticsNodes()
            .let { assertEquals("the spinner is still shown", 0, it.size) }
        compose.onNodeWithText(ctx.getString(R.string.common_retry)).performClick()
        compose.waitForIdle()
        assertEquals("retry loads the same set", listOf("10305-1", "10305-1"), loaded)
    }

    @Test
    fun `if the camera is permanently denied, the hint names the way via the settings`() {
        var typed = 0
        show {
            Box(Modifier.fillMaxSize().background(Color.Black)) {
                CameraPermissionHint("Zweck", "Eintippen", typeInOn = {}, denied = true) { typed++ }
            }
        }
        compose.onNodeWithText(ctx.getString(R.string.scanner_camera_locked)).fetchSemanticsNode("Die Erklärung fehlt")
        compose.onAllNodesWithText(ctx.getString(R.string.scanner_allow)).fetchSemanticsNodes()
            .let { assertEquals("the dead button is still shown", 0, it.size) }
        compose.onNodeWithText(ctx.getString(R.string.scanner_camera_settings)).performClick()
        assertEquals(1, typed)
    }

    @Test
    fun `if the camera is missing, the hint says what for and offers typing`() {
        var typed = 0
        val purpose = ctx.getString(R.string.scanner_camera_purpose_barcode)
        val typeIn = ctx.getString(R.string.scanner_number_type_in)
        show {
            Box(Modifier.fillMaxSize().background(Color.Black)) {
                CameraPermissionHint(purpose, typeIn, typeInOn = { typed++ }) {}
            }
        }
        compose.onNodeWithText(purpose).fetchSemanticsNode("Der Zweck fehlt")
        compose.onNodeWithText(typeIn).performClick()
        assertEquals("typing does not lead on", 1, typed)
    }
}
