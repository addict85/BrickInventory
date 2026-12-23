package ch.brickinventoryapp.account

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import ch.brickinventoryapp.account.ui.SecondFactorUiState
import ch.brickinventoryapp.account.ui.screens.SecondFactorCard
import ch.brickinventoryapp.account.ui.screens.SecondFactorRequiredMask
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.createAndroidComposeRule
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows
import org.robolectric.annotation.Config
import java.io.ByteArrayOutputStream

/**
 * Recovery codes leave the screen as a file; „Share“ (ACTION_SEND, the target app reads along) appears only
 * where no document provider takes the file. A written file ends the step, so the codes leave the state at once.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  `if (export.shareOffered)` dropped in FreshCodes → red “with a document provider the settings offer no sharing”
 *
 * Counter-checks (planned, verify in test phase):
 *   B  the same in MaskCodes → red “with a document provider the mask offers no sharing”
 *   C  canCreateDocument() always true → red “without a document provider sharing stays the way out”
 *   D  rememberCodesExport calling onSaved only on „Done“ → red “a written file clears the codes from the settings”
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class RecoveryCodesExportTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val codes = listOf("aaaa-bbbb", "cccc-dddd")
    private val uiState = mutableStateOf(SecondFactorUiState(active = true, codes = codes))
    private var cleared = 0

    private fun text(id: Int) = compose.activity.getString(id)

    private fun buttons(id: Int) = compose.onAllNodes(hasText(text(id)) and hasClickAction()).fetchSemanticsNodes().size

    /** A document provider like DocumentsUI: it answers ACTION_CREATE_DOCUMENT for text files. */
    private fun withDocumentProvider() {
        val provider = ComponentName("com.android.documentsui", "com.android.documentsui.picker.PickActivity")
        val packages = Shadows.shadowOf(compose.activity.packageManager)
        packages.addActivityIfNotPresent(provider)
        packages.addIntentFilterForActivity(
            provider,
            IntentFilter(Intent.ACTION_CREATE_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                addCategory(Intent.CATEGORY_DEFAULT)
                addDataType("text/plain")
            },
        )
    }

    private fun showSettings() {
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                // In a scrolling column as on the settings page, where the save button may sit below the fold.
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    SecondFactorCard(
                        uiState.value,
                        onSetUp = {},
                        onConfirm = {},
                        onNewCodes = {},
                        onTurnOff = {},
                        onBack = {
                            cleared++
                            uiState.value = SecondFactorUiState(active = true)
                        },
                        guard = { _, then -> then() },
                    )
                }
            }
        }
        compose.waitForIdle()
    }

    private fun showMask() {
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                SecondFactorRequiredMask(uiState.value, {}, {}, onNext = { cleared++ }, onLogout = {}, guard = { _, next -> next() })
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `with a document provider the settings offer no sharing`() {
        withDocumentProvider()
        showSettings()
        assertEquals(1, buttons(R.string.zf_codes_save))
        assertEquals("sharing beside a working file save", 0, buttons(R.string.zf_share))
    }

    @Test
    fun `with a document provider the mask offers no sharing`() {
        withDocumentProvider()
        showMask()
        assertEquals(1, buttons(R.string.zf_codes_save))
        assertEquals("sharing beside a working file save", 0, buttons(R.string.zf_share))
    }

    @Test
    fun `without a document provider sharing stays the way out`() {
        showSettings()
        assertEquals(1, buttons(R.string.zf_share))
    }

    @Test
    fun `a written file clears the codes from the settings`() {
        withDocumentProvider()
        showSettings()
        compose.onNode(hasText(text(R.string.zf_codes_save)) and hasClickAction()).performScrollTo().performClick()
        compose.waitForIdle()
        val started = checkNotNull(Shadows.shadowOf(compose.activity).nextStartedActivityForResult)
        val target = Uri.parse("content://dokumente.test/codes.txt")
        Shadows.shadowOf(compose.activity.contentResolver).registerOutputStream(target, ByteArrayOutputStream())
        Shadows.shadowOf(compose.activity).receiveResult(started.intent, Activity.RESULT_OK, Intent().setData(target))
        compose.waitForIdle()
        assertEquals("the codes stay in the state after the file was written", 1, cleared)
        assertEquals("the codes still stand on screen", 0, buttons(R.string.zf_codes_save))
    }
}
