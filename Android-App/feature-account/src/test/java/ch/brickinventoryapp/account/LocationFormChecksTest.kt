package ch.brickinventoryapp.account

import android.content.Context
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.ui.screens.LocationsCard
import ch.brickinventoryapp.account.ui.viewmodel.SettingsActions
import ch.brickinventoryapp.model.domain.AlarmDirection
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The storage location's name dialog is never locked for an empty name: „Add“ stays tappable, marks the field,
 * puts the focus there with its error in the semantics, and creates nothing.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   B  onConfirm without checks.submit() → red “nothing is created” (an empty name sent)
 *
 * Counter-checks (planned, verify in test phase):
 *   A  confirmEnabled = name.isNotBlank() back in LocationNameDialog → red “Add stays tappable”
 *   C  the field without checked() → red “the focus goes into the empty name”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class LocationFormChecksTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val created = mutableListOf<String>()

    private val actions = object : SettingsActions {
        override fun saveSettings(currency: CurrencyCode, condition: Condition) = Unit
        override fun saveUserDefaultCondition(condition: Condition?) = Unit
        override fun loadAlarmOverview() = Unit
        override fun changeAlarmThreshold(setNumber: String, condition: Condition, direction: AlarmDirection, threshold: Money) = Unit
        override fun setAlarmThreshold(setNumber: String, condition: Condition, direction: AlarmDirection, raw: String) = Unit
        override fun deleteAlarm(setNumber: String, condition: Condition) = Unit
        override fun createAlarm(setNumber: String, condition: Condition, direction: AlarmDirection, raw: String) = Unit
        override fun loadOwnLocations() = Unit
        override fun createLocation(name: String) {
            created += name
        }
        override fun renameLocation(id: Int, name: String) = Unit
        override fun switchLocationDefault(id: Int, isDefault: Boolean) = Unit
        override fun deleteLocation(id: Int) = Unit
    }

    @Test
    fun `an empty name is marked, focused and not created`() {
        compose.setContent { BrickInventoryManagerTheme { LocationsCard(StorageUiState(), actions) } }
        compose.onNode(hasText(ctx.getString(R.string.storage_add_button)) and hasClickAction()).performClick()
        compose.waitForIdle()
        compose.onNode(hasText(ctx.getString(R.string.storage_add)) and hasClickAction() and hasAnyAncestor(isDialog()))
            .assertIsEnabled().performClick()
        compose.waitForIdle()
        val field = compose.onNode(hasSetTextAction() and hasText(ctx.getString(R.string.storage_name)))
        field.assertIsFocused()
        assertEquals(ctx.getString(R.string.storage_name_missing), field.fetchSemanticsNode().config.getOrNull(SemanticsProperties.Error))
        assertEquals("nothing is created", emptyList<String>(), created)
    }
}
