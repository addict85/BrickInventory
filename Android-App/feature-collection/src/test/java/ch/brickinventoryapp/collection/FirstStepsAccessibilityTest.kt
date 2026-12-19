package ch.brickinventoryapp.collection

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.junit4.accessibility.enableAccessibilityChecks
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import ch.brickinventoryapp.collection.ui.BarcodeUiState
import ch.brickinventoryapp.collection.ui.GalleryUiState
import ch.brickinventoryapp.collection.ui.screens.GalleryEvents
import ch.brickinventoryapp.collection.ui.screens.GalleryScreen
import ch.brickinventoryapp.collection.ui.screens.GalleryState
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode

/**
 * The empty collection with its first steps under the Accessibility Test Framework, at normal and at 200 % font:
 * the scroll to the card runs the checks over buttons, texts and the check marks.
 *
 * Counter-check (to be seen red in the next run): the done step's text tinted outlineVariant instead of
 * onSurfaceVariant → both tests red (ATF text contrast below 4.5:1).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FirstStepsAccessibilityTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val ctx get() = compose.activity

    @Before
    fun setUp() = compose.enableAccessibilityChecks()

    private fun show(fontScale: Float) {
        val events = GalleryEvents(
            search = {},
            theme = {},
            sorting = {},
            account = {},
            storageLocation = {},
            refresh = {},
            setRecord = {},
            manualEntryAcknowledged = {}
        )
        val state = GalleryState(
            AppUiState(isAdmin = true),
            ScopeUiState(),
            GalleryUiState(),
            emptyMap(),
            BarcodeUiState(),
            StorageUiState(),
        )
        val images = coil3.ImageLoader.Builder(ctx).build()
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale)) {
                BrickInventoryManagerTheme {
                    GalleryScreen(state, events, images, onScanBarcode = {}, onSetClick = {})
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText(ctx.getString(R.string.first_steps_pair), useUnmergedTree = true).performScrollTo()
    }

    @Test
    fun `the first steps pass the accessibility checks`() = show(1f)

    @Test
    fun `the first steps pass the accessibility checks at 200 percent font`() = show(2f)
}
