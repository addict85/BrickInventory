package ch.brickinventoryapp.ui.screens

import com.google.zxing.BarcodeFormat
import com.google.zxing.MultiFormatWriter
import com.google.zxing.common.BitMatrix
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The scanner engine of the `foss` build on synthetic camera planes: ZXing finds an EAN-13 and a QR code in the
 * luminance plane, also with row padding and with the barcode across the frame, and reads only the formats asked for.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  decodeLuma() without the second, turned attempt → red "a barcode across the frame is read too"
 *
 * Counter-checks (planned, verify in test phase):
 *   B  the row copy using `row * width` instead of `row * rowStride` → red "rows with padding are read"
 *   C  POSSIBLE_FORMATS dropped from zxingReader() → red "only the formats asked for are read"
 */
class ZxingFrameReadersTest {
    private val ean = "4006381333931"

    /** A plane as CameraX hands it out: one byte per pixel, [padding] extra bytes per row. */
    private fun plane(matrix: BitMatrix, padding: Int = 0): Triple<ByteArray, Int, Int> {
        val stride = matrix.width + padding
        val bytes = ByteArray(stride * matrix.height) { 0xFF.toByte() }
        for (y in 0 until matrix.height) for (x in 0 until matrix.width) if (matrix[x, y]) bytes[y * stride + x] = 0
        return Triple(bytes, stride, matrix.height)
    }

    private fun read(formats: Set<CodeFormat>, matrix: BitMatrix, padding: Int = 0): String? {
        val (bytes, stride, height) = plane(matrix, padding)
        return zxingReader(formats).decodeLuma(bytes, matrix.width, height, stride)
    }

    private fun barcode(width: Int = 600, height: Int = 200) = MultiFormatWriter().encode(ean, BarcodeFormat.EAN_13, width, height)

    /** The same barcode turned by 90°, as the sensor sees a box held upright in front of the phone. */
    private fun turned(m: BitMatrix): BitMatrix = BitMatrix(m.height, m.width).apply {
        for (y in 0 until m.height) for (x in 0 until m.width) if (m[x, y]) set(m.height - 1 - y, x)
    }

    @Test
    fun `an EAN-13 is read`() = assertEquals(ean, read(setOf(CodeFormat.EAN_13, CodeFormat.UPC_A), barcode()))

    @Test
    fun `rows with padding are read`() = assertEquals(ean, read(setOf(CodeFormat.EAN_13), barcode(), padding = 64))

    @Test
    fun `a barcode across the frame is read too`() = assertEquals(ean, read(setOf(CodeFormat.EAN_13), turned(barcode())))

    @Test
    fun `a QR code is read`() {
        val qr = MultiFormatWriter().encode("https://brick.example.org/pair#k=1", BarcodeFormat.QR_CODE, 400, 400)
        assertEquals("https://brick.example.org/pair#k=1", read(setOf(CodeFormat.QR_CODE), qr))
    }

    @Test
    fun `only the formats asked for are read`() {
        val qr = MultiFormatWriter().encode("https://brick.example.org/", BarcodeFormat.QR_CODE, 400, 400)
        assertNull(read(setOf(CodeFormat.EAN_13, CodeFormat.UPC_A), qr))
        assertNull(read(setOf(CodeFormat.QR_CODE), barcode()))
    }

    @Test
    fun `an empty frame reads nothing`() = assertNull(read(setOf(CodeFormat.EAN_13), BitMatrix(640, 480)))

    @Test
    fun `the foss engine has no text recognition`() = assertNull(ZxingFrameReaders().text())
}
