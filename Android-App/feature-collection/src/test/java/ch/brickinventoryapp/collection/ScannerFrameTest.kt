package ch.brickinventoryapp.collection

import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import ch.brickinventoryapp.collection.ui.screens.ScanCallbacks
import ch.brickinventoryapp.collection.ui.screens.rememberFrameAnalyzer
import ch.brickinventoryapp.ui.screens.CodeFormat
import ch.brickinventoryapp.ui.screens.FrameReader
import ch.brickinventoryapp.ui.screens.FrameReaders
import ch.brickinventoryapp.ui.screens.LocalFrameReaders
import ch.brickinventoryapp.ui.testing.createComposeRule
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.lang.reflect.Proxy

/**
 * The scanner behind the dialog of a hit: the camera keeps delivering frames, but none is read any more, by barcode
 * or text recognition, until the scanner is released. Every frame is closed, or the camera would stall.
 *
 * Counter-check (seen red): `if (frozen)` instead of `if (isFrozen)` in rememberFrameAnalyzer → red “frozen”.
 */
@RunWith(RobolectricTestRunner::class)
class ScannerFrameTest {

    @get:Rule
    val compose = createComposeRule()

    private val read = mutableListOf<String>()
    private var closed = 0

    private inner class Reader(val name: String) : FrameReader {
        override fun read(frame: ImageProxy, done: (Result<String?>) -> Unit) {
            read += name
            done(Result.success(null))
        }

        override fun close() = Unit
    }

    private val readers = object : FrameReaders {
        override fun codes(formats: Set<CodeFormat>): FrameReader = Reader("code")
        override fun text(): FrameReader = Reader("text")
    }

    private fun frame(): ImageProxy =
        Proxy.newProxyInstance(javaClass.classLoader, arrayOf(ImageProxy::class.java)) { _, method, _ ->
            check(method.name == "close") { "unexpected: ${method.name}" }
            closed++
            null
        } as ImageProxy

    @Test
    fun `a frozen scanner reads no frame and goes on once released`() {
        var frozen by mutableStateOf(false)
        lateinit var analyzer: ImageAnalysis.Analyzer
        val callbacks = ScanCallbacks(onBarcodeFound = {}, onSetNumberFound = {}, onStatus = {})
        compose.setContent {
            CompositionLocalProvider(LocalFrameReaders provides readers) {
                analyzer = rememberFrameAnalyzer(frozen, ocrEnabled = true, callbacks)
            }
        }
        compose.waitForIdle()
        // Text is read only every few frames.
        repeat(20) { analyzer.analyze(frame()) }
        assertEquals("running", setOf("code", "text"), read.toSet())

        read.clear()
        compose.runOnIdle { frozen = true }
        compose.waitForIdle()
        repeat(20) { analyzer.analyze(frame()) }
        assertEquals("frozen", emptyList<String>(), read)

        compose.runOnIdle { frozen = false }
        compose.waitForIdle()
        analyzer.analyze(frame())
        assertEquals("released", "code", read.first())
        assertEquals("every frame is closed", 41, closed)
    }
}
