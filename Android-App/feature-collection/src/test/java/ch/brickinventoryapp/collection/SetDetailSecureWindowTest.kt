package ch.brickinventoryapp.collection

import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalContext
import ch.brickinventoryapp.collection.ui.SetDetailUiState
import ch.brickinventoryapp.collection.ui.screens.SetDetailScreen
import ch.brickinventoryapp.collection.ui.screens.SetDetailState
import ch.brickinventoryapp.collection.ui.viewmodel.SetDetailActions
import ch.brickinventoryapp.model.domain.AlarmDirection
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.file.FileRef
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import coil3.ImageLoader
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner

/**
 * The set detail shows the purchase price: its window carries FLAG_SECURE without the „hide preview“ switch.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  PrivacyShield() removed from SetDetailScreen → red “the set detail secures its window”
 */
@RunWith(RobolectricTestRunner::class)
class SetDetailSecureWindowTest {

    @get:Rule
    val compose = createComposeRule()

    private object Idle : SetDetailActions {
        override fun refresh() = Unit
        override fun setPriceAlert(setNumber: String, direction: AlarmDirection, raw: String, condition: Condition) = Unit
        override fun changeQuantityBy(setNumber: String, step: Int) = Unit
        override fun setSetLocation(setNumber: String, location: String) = Unit
        override fun loadLocationStock(owner: List<Int>) = Unit
        override fun uploadInstruction(setNumber: String, file: FileRef) = Unit
        override fun deleteInstruction(setNumber: String, instructionId: Int) = Unit
    }

    private val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()

    @Test
    fun `the set detail secures its window`() {
        val set = SetView("75192-1", name = "Millennium Falcon", quantity = 1, avgPurchasePrice = Money.from(712.5))
        val state = SetDetailState(AppUiState(currency = CurrencyCode.CHF), SetDetailUiState(setDetail = set), StorageUiState())
        val images = ImageLoader.Builder(activity).build()
        compose.setContent {
            CompositionLocalProvider(LocalContext provides activity) {
                BrickInventoryManagerTheme {
                    SetDetailScreen(
                        setNumber = "75192-1",
                        uiState = state,
                        actions = Idle,
                        serverUrl = "",
                        imageLoader = images,
                        onBack = {},
                        onDelete = {},
                        addresses = NetworkAddressRules,
                    )
                }
            }
        }
        compose.waitForIdle()
        val flags = activity.window.attributes.flags
        assertTrue("the set detail secures its window", flags and WindowManager.LayoutParams.FLAG_SECURE != 0)
    }
}
