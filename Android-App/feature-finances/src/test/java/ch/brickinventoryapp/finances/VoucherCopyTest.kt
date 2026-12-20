package ch.brickinventoryapp.finances

import android.content.ClipDescription
import android.content.ClipboardManager
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import ch.brickinventoryapp.finances.ui.CopyJob
import ch.brickinventoryapp.finances.ui.VoucherUiState
import ch.brickinventoryapp.finances.ui.screens.VoucherCardActions
import ch.brickinventoryapp.finances.ui.screens.VoucherCopy
import ch.brickinventoryapp.finances.ui.screens.VouchersCard
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.VoucherView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.ui.util.LocalSdkLevel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The voucher page's copy path: number and PIN reach the clipboard marked sensitive (Android 13 and later hide
 * them from keyboard and copy preview), and the card warns only where the system does not hide them. The warning
 * is checked at the device's own level, without overriding LocalSdkLevel, and at a level below 13.
 *
 * Counter-checks (each alone, then reverted):
 *   A  VoucherCopy writing ClipData.newPlainText through ClipboardManager instead of SecretClipboard.copy →
 *      red „a copied PIN lands on the clipboard marked sensitive …“ (no EXTRA_IS_SENSITIVE)
 *   B  VoucherCopy calling onCopied twice, or LaunchedEffect keyed on Unit → red: the same test (acknowledged)
 *   C  SecretCopyWarning without its early return for secretCopyable → red „the card warns …“ (at API 35)
 *   D  VouchersCard without SecretCopyWarning() → red: the same test (at level 32)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class VoucherCopyTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun text(id: Int) = compose.activity.getString(id)

    @Test
    fun `a copied PIN lands on the clipboard marked sensitive, once per job`() {
        val acknowledged = mutableListOf<CopyJob>()
        var job: CopyJob? by mutableStateOf(null)
        var recompose by mutableIntStateOf(0)
        compose.setContent {
            recompose.let { VoucherCopy(job, "Gutscheine") { acknowledged += it } }
        }
        val pin = CopyJob("4711", isNumber = false)
        job = pin
        compose.waitForIdle()
        recompose++
        compose.waitForIdle()

        val clip = checkNotNull(compose.activity.getSystemService(ClipboardManager::class.java).primaryClip)
        assertEquals("4711", clip.getItemAt(0).text.toString())
        assertTrue("marked sensitive", clip.description.extras.getBoolean(ClipDescription.EXTRA_IS_SENSITIVE))
        assertEquals(listOf(pin), acknowledged)
    }

    @Test
    fun `the card warns before copying only where the system shows copied secrets`() {
        val state = VoucherUiState(
            vouchers = listOf(VoucherView(7, "6061 2345 6789", "4711", Money.fromText("50.00")!!, CurrencyCode.CHF, false, null, null)),
        )
        var level: Int? by mutableStateOf(null)
        compose.setContent {
            BrickInventoryManagerTheme {
                val override = level
                if (override == null) {
                    VouchersCard(state, object : VoucherCardActions {})
                } else {
                    CompositionLocalProvider(LocalSdkLevel provides override) { VouchersCard(state, object : VoucherCardActions {}) }
                }
            }
        }
        compose.onNodeWithText(text(R.string.secret_copy_warning)).assertDoesNotExist()
        level = 32
        compose.waitForIdle()
        compose.onNodeWithText(text(R.string.secret_copy_warning)).assertExists()
    }
}
