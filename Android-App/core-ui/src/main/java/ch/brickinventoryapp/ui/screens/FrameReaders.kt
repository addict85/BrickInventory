package ch.brickinventoryapp.ui.screens

import androidx.camera.core.ImageProxy
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.staticCompositionLocalOf

/** The codes the scanners look for. */
public enum class CodeFormat { QR_CODE, EAN_13, UPC_A }

/**
 * Reads one camera frame. [read] calls `done` exactly once, on any thread, with the first value found,
 * null for none, or the failure; only then may the caller close the frame.
 */
public interface FrameReader : AutoCloseable {
    public fun read(frame: ImageProxy, done: (Result<String?>) -> Unit)
}

/**
 * The recognition engine of this build: ML Kit from Google Play services in `play`, ZXing without text
 * recognition in `foss` (app, src/<distribution>). The areas see only this, so none needs Google's libraries.
 */
public interface FrameReaders {
    public fun codes(formats: Set<CodeFormat>): FrameReader

    /** Set numbers read as text; null where the build has no text recognition. */
    public fun text(): FrameReader?
}

/** Reads nothing: what a preview or a screen test without the app's engine sees. */
public object NoFrameReaders : FrameReaders {
    private object Nothing : FrameReader {
        override fun read(frame: ImageProxy, done: (Result<String?>) -> Unit): Unit = done(Result.success(null))
        override fun close(): Unit = Unit
    }

    override fun codes(formats: Set<CodeFormat>): FrameReader = Nothing
    override fun text(): FrameReader? = null
}

/** Provided by MainActivity from the app's Hilt graph. */
public val LocalFrameReaders: ProvidableCompositionLocal<FrameReaders> = staticCompositionLocalOf { NoFrameReaders }
