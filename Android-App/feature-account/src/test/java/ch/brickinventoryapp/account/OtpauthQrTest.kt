package ch.brickinventoryapp.account

import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import ch.brickinventoryapp.account.ui.screens.KeyForTheApp
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The 2FA key as a QR code for an authenticator on a second device: what a camera reads from the
 * drawn picture is exactly the otpauth link, in light and dark mode, under FLAG_SECURE; without a
 * valid link there is no picture.
 *
 * Counter-checks (run locally):
 *   QR encodes the link without its last character → red “the QR code holds exactly the link”
 *   modules drawn in onSurface instead of black → red “in dark mode the QR code stays readable”
 *   QR shown for any otpauth text (no otpauthAddress) → red “an invalid link shows no QR code”
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class OtpauthQrTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val link = "otpauth://totp/BrickInventory:brickfan?secret=JBSWY3DPEHPK3PXP&issuer=BrickInventory&digits=6"
    private val otpauth = mutableStateOf<String?>(null)

    private fun show(link: String?, dark: Boolean = false) {
        otpauth.value = link
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC, dark = dark) {
                Column { KeyForTheApp("JBSWY3DPEHPK3PXP", otpauth.value) }
            }
        }
        compose.waitForIdle()
    }

    private fun qr() = compose.onNodeWithContentDescription(compose.activity.getString(R.string.zf_qr_description))

    /** Decodes the drawn picture the way a scanner app would: from pixels, not from the matrix. */
    private fun scanned(): String {
        val pixels = qr().captureToImage().toPixelMap()
        val argb = IntArray(pixels.width * pixels.height) { i ->
            pixels[i % pixels.width, i / pixels.width].let {
                val v = if (it.red + it.green + it.blue < 1.5f) 0 else 255
                (0xFF shl 24) or (v shl 16) or (v shl 8) or v
            }
        }
        val bitmap = BinaryBitmap(HybridBinarizer(RGBLuminanceSource(pixels.width, pixels.height, argb)))
        return QRCodeReader().decode(bitmap, mapOf(DecodeHintType.TRY_HARDER to true)).text
    }

    @Test
    fun `the QR code holds exactly the link`() {
        show(link)
        assertEquals(link, scanned())
        val secure = compose.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE
        assertTrue("QR code with the secret without FLAG_SECURE", secure != 0)
    }

    @Test
    fun `in dark mode the QR code stays readable`() {
        show(link, dark = true)
        assertEquals(link, scanned())
    }

    @Test
    fun `an invalid link shows no QR code`() {
        show("https://example.com/?secret=JBSWY3DPEHPK3PXP")
        qr().assertDoesNotExist()
        otpauth.value = null
        compose.waitForIdle()
        qr().assertDoesNotExist()
    }
}
