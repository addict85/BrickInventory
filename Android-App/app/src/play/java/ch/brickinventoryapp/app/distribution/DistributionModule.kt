package ch.brickinventoryapp.app.distribution

import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageProxy
import ch.brickinventoryapp.ui.screens.CodeFormat
import ch.brickinventoryapp.ui.screens.FrameReader
import ch.brickinventoryapp.ui.screens.FrameReaders
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/** Distribution `play`: ML Kit from Google Play services reads codes and set numbers (app/build.gradle.kts). */
@Module
@InstallIn(SingletonComponent::class)
internal object DistributionModule {
    @Provides
    fun frameReaders(): FrameReaders = MlKitFrameReaders
}

private object MlKitFrameReaders : FrameReaders {
    override fun codes(formats: Set<CodeFormat>): FrameReader = MlKitCodes(formats)

    // The Latin model: Play services download it at install time (manifest, com.google.mlkit.vision.DEPENDENCIES).
    override fun text(): FrameReader = MlKitText()
}

private fun CodeFormat.mlKit(): Int = when (this) {
    CodeFormat.QR_CODE -> Barcode.FORMAT_QR_CODE
    CodeFormat.EAN_13 -> Barcode.FORMAT_EAN_13
    CodeFormat.UPC_A -> Barcode.FORMAT_UPC_A
}

// imageProxy.image needs the opt-in as @androidx.annotation.OptIn (Java marker; lint UnsafeOptInUsageError).
@androidx.annotation.OptIn(ExperimentalGetImage::class)
private fun ImageProxy.input(): InputImage? = image?.let { InputImage.fromMediaImage(it, imageInfo.rotationDegrees) }

private class MlKitCodes(formats: Set<CodeFormat>) : FrameReader {
    private val scanner = formats.map { it.mlKit() }.let { all ->
        BarcodeScanning.getClient(BarcodeScannerOptions.Builder().setBarcodeFormats(all.first(), *all.drop(1).toIntArray()).build())
    }

    override fun read(frame: ImageProxy, done: (Result<String?>) -> Unit) {
        val input = frame.input() ?: return done(Result.success(null))
        // Success and failure exclude each other: exactly one of them answers.
        scanner.process(input)
            .addOnSuccessListener { codes -> done(Result.success(codes.firstOrNull { it.rawValue != null }?.rawValue)) }
            .addOnFailureListener { done(Result.failure(it)) }
    }

    override fun close() = scanner.close()
}

private class MlKitText : FrameReader {
    private val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)

    override fun read(frame: ImageProxy, done: (Result<String?>) -> Unit) {
        val input = frame.input() ?: return done(Result.success(null))
        recognizer.process(input)
            .addOnSuccessListener { done(Result.success(it.text)) }
            .addOnFailureListener { done(Result.failure(it)) }
    }

    override fun close() = recognizer.close()
}
