package ch.brickinventoryapp.collection.ui.screens

import androidx.camera.core.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.ui.screens.CodeFormat
import ch.brickinventoryapp.ui.screens.LocalFrameReaders
import ch.brickinventoryapp.ui.screens.imageAnalyse
import java.util.concurrent.Executors

/** What the scanner reports: a barcode, a set number read as text, or a status line. */
internal class ScanCallbacks(
    val onBarcodeFound: (String) -> Unit,
    /** SET NUMBER read via text recognition — needs NO EAN resolution. */
    val onSetNumberFound: (String) -> Unit,
    val onStatus: (ScanStatus) -> Unit,
)

/**
 * The scanner's decisions per frame, without camera and ML Kit: a value counts once it was read [CONFIRM_NEEDED] times
 * in a row; text recognition runs only on frames without a barcode and at most every [OCR_INTERVAL_MS], so the analysis
 * thread gets free in between and focus doesn't feel sluggish. The barcode reader runs on every frame regardless.
 */
internal class ScanDecider(private val ocrEnabled: Boolean, private val now: () -> Long = Clock.System::now) {
    /** What to do with a frame. */
    sealed interface Step {
        data class Found(val value: String) : Step
        data class Status(val confirming: Boolean) : Step

        /** No barcode: hand the frame to text recognition. */
        data object ReadText : Step
    }

    private var lastValue = ""
    private var confirmCount = 0
    private var lastOcr = 0L

    /** The barcode reader's result for a frame, null without a barcode. */
    fun onBarcode(value: String?): Step {
        if (value != null) return confirm(value)
        // No barcode in the frame → text recognition. The order is deliberate: the barcode is
        // unambiguous, the read number only probable — on the box the barcode wins, text
        // recognition applies on the instructions.
        val time = now()
        if (time - lastOcr < OCR_INTERVAL_MS) return Step.Status(confirming = false)
        lastOcr = time
        return if (ocrEnabled) Step.ReadText else Step.Status(confirming = false)
    }

    /** Text recognition's best set number for a frame, null without one. */
    fun onText(candidate: String?): Step =
        // The same multi-confirmation as for the barcode: a single misread shouldn't
        // immediately trigger a dialog.
        if (candidate != null) confirm(candidate) else Step.Status(confirming = false)

    private fun confirm(value: String): Step {
        if (value == lastValue) {
            confirmCount++
        } else {
            lastValue = value
            confirmCount = 1
        }
        return if (confirmCount >= CONFIRM_NEEDED) Step.Found(value) else Step.Status(confirming = true)
    }

    companion object {
        const val CONFIRM_NEEDED = 2

        /**
         * Minimum gap between two text recognitions: small enough that a held-up instruction
         * booklet is read right away, large enough that the analysis thread gets free in between.
         */
        const val OCR_INTERVAL_MS = 700L
    }
}

/**
 * Image analysis of the scanner (barcode, text, confirmation, throttling via [ScanDecider]), apart from
 * the camera preview: recognition work has nothing to do with PreviewView, lifecycle and focus. The engine
 * comes from the app (LocalFrameReaders); a build without text recognition reads barcodes only.
 */
@Composable
internal fun rememberBarcodeAnalyzer(
    frozen: Boolean,
    ocrEnabled: Boolean,
    callbacks: ScanCallbacks,
): ImageAnalysis {
    val readers = LocalFrameReaders.current
    val executor = remember { Executors.newSingleThreadExecutor() }
    val barcodeReader = remember(readers) { readers.codes(setOf(CodeFormat.EAN_13, CodeFormat.UPC_A)) }
    val textReader = remember(readers) { if (ocrEnabled) readers.text() else null }
    val decider = remember(textReader) { ScanDecider(textReader != null) }

    // remember() has no cleanup hook: without this DisposableEffect the analysis thread and the readers
    // (native resources in ML Kit) would leak on every visit to the scanner. The camera itself hangs on the
    // lifecycleOwner and is released by CameraX.
    DisposableEffect(barcodeReader, textReader) {
        onDispose {
            runCatching { barcodeReader.close() }
            runCatching { textReader?.close() }
            executor.shutdown()
        }
    }
    val report: (ScanDecider.Step, Boolean) -> Unit = { step, asText ->
        when (step) {
            is ScanDecider.Step.Found -> if (asText) callbacks.onSetNumberFound(step.value) else callbacks.onBarcodeFound(step.value)
            is ScanDecider.Step.Status -> callbacks.onStatus(if (step.confirming) ScanStatus.Confirming else ScanStatus.Aim)
            ScanDecider.Step.ReadText -> Unit
        }
    }
    val imageAnalyzer = remember(barcodeReader, textReader) {
        // Setup including AF mode: ui/screens/CameraSetup.kt — the same settings as in SetupScreen, only
        // with more resolution for small EAN bars and text recognition.
        imageAnalyse(1920, 1080)
            .also { analysis ->
                analysis.setAnalyzer(executor) { imageProxy ->
                    if (frozen) {
                        imageProxy.close()
                        return@setAnalyzer
                    }
                    // Every exit closes the frame exactly once: barcode found or failed, no text
                    // recognition, text recognition done. Text recognition runs on the same frame, so the
                    // barcode result must not close it first.
                    barcodeReader.read(imageProxy) { barcode ->
                        val found = barcode.getOrElse {
                            callbacks.onStatus(ScanStatus.Failed)
                            imageProxy.close()
                            return@read
                        }
                        val step = decider.onBarcode(found)
                        if (step != ScanDecider.Step.ReadText || textReader == null) {
                            report(step, false)
                            imageProxy.close()
                            return@read
                        }
                        textReader.read(imageProxy) { text ->
                            text.onSuccess { report(decider.onText(setNumberCandidates(it.orEmpty()).firstOrNull()), true) }
                                .onFailure { callbacks.onStatus(ScanStatus.Aim) }
                            imageProxy.close()
                        }
                    }
                }
            }
    }

    return imageAnalyzer
}
