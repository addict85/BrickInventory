package ch.brickinventoryapp.account.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.resources.R
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.common.BitMatrix
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import kotlin.math.floor

/** The module grid of [text] with a quiet zone of four modules; null if it does not fit a QR code. */
internal fun qrModules(text: String): BitMatrix? = runCatching {
    QRCodeWriter().encode(
        text,
        BarcodeFormat.QR_CODE,
        0,
        0,
        mapOf(
            EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M,
            EncodeHintType.MARGIN to 4,
            EncodeHintType.CHARACTER_SET to "UTF-8",
        )
    )
}.getOrNull()

/**
 * The otpauth link as a QR code, for an authenticator on a second device: the phone that shows
 * it cannot scan itself. Black on white in every theme and whole pixels per module, so a camera
 * reads it in dark mode too. The description names the purpose, never the secret.
 */
@Composable
internal fun OtpauthQr(uri: String, modifier: Modifier = Modifier) {
    val modules = remember(uri) { qrModules(uri) } ?: return
    val description = stringResource(R.string.zf_qr_description)
    Canvas(modifier.size(220.dp).semantics { contentDescription = description }) {
        drawRect(Color.White)
        val cell = floor(size.minDimension / modules.width)
        val start = Offset((size.width - cell * modules.width) / 2, (size.height - cell * modules.height) / 2)
        for (y in 0 until modules.height) for (x in 0 until modules.width) {
            if (modules[x, y]) drawRect(Color.Black, start + Offset(x * cell, y * cell), Size(cell, cell))
        }
    }
}
