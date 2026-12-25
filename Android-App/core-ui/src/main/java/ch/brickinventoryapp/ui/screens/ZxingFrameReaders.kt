package ch.brickinventoryapp.ui.screens

import androidx.camera.core.ImageProxy
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer

/**
 * The scanners without Google Play services (distribution `foss`): ZXing reads the luminance plane of the
 * YUV frame on the analysis thread. There is no free text recognition small enough to ship, so [text] is null
 * and the scanner reads barcodes only. Lives here, not in the app, so the normal build compiles and tests it.
 */
public class ZxingFrameReaders : FrameReaders {
    override fun codes(formats: Set<CodeFormat>): FrameReader = ZxingCodes(formats)
    override fun text(): FrameReader? = null
}

private class ZxingCodes(formats: Set<CodeFormat>) : FrameReader {
    private val reader = zxingReader(formats)

    override fun read(frame: ImageProxy, done: (Result<String?>) -> Unit) {
        val plane = frame.planes.firstOrNull() ?: return done(Result.success(null))
        val bytes = plane.buffer.let { b -> ByteArray(b.remaining()).also { b.get(it) } }
        done(runCatching { reader.decodeLuma(bytes, frame.width, frame.height, plane.rowStride) })
    }

    override fun close(): Unit = Unit
}

internal fun zxingReader(formats: Set<CodeFormat>): MultiFormatReader = MultiFormatReader().apply {
    setHints(
        mapOf(
            DecodeHintType.POSSIBLE_FORMATS to formats.map {
                when (it) {
                    CodeFormat.QR_CODE -> BarcodeFormat.QR_CODE
                    CodeFormat.EAN_13 -> BarcodeFormat.EAN_13
                    CodeFormat.UPC_A -> BarcodeFormat.UPC_A
                }
            },
            DecodeHintType.TRY_HARDER to true,
        )
    )
}

/**
 * The first code in a luminance plane of [width] × [height] with [rowStride] bytes per row, or null. A 1D
 * barcode is only read along its bars, and the sensor frame lies across a phone held upright: the plane is
 * tried a second time turned by 90°.
 */
internal fun MultiFormatReader.decodeLuma(plane: ByteArray, width: Int, height: Int, rowStride: Int): String? {
    val luma = ByteArray(width * height)
    for (row in 0 until height) System.arraycopy(plane, row * rowStride, luma, row * width, width)
    return decodeOrNull(luma, width, height) ?: decodeOrNull(turned(luma, width, height), height, width)
}

private fun MultiFormatReader.decodeOrNull(luma: ByteArray, width: Int, height: Int): String? = try {
    decodeWithState(BinaryBitmap(HybridBinarizer(PlanarYUVLuminanceSource(luma, width, height, 0, 0, width, height, false)))).text
} catch (_: ReaderException) {
    null
} finally {
    reset()
}

private fun turned(luma: ByteArray, width: Int, height: Int): ByteArray {
    val out = ByteArray(luma.size)
    for (y in 0 until height) for (x in 0 until width) out[x * height + (height - 1 - y)] = luma[y * width + x]
    return out
}
