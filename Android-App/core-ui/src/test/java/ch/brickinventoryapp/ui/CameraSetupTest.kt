package ch.brickinventoryapp.ui

import android.hardware.camera2.CaptureRequest
import android.os.SystemClock
import android.view.MotionEvent
import androidx.camera.core.CameraControl
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.FocusMeteringResult
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.core.SessionConfig
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.ui.screens.cameraPreview
import ch.brickinventoryapp.ui.screens.imageAnalyse
import ch.brickinventoryapp.ui.screens.scannerSession
import ch.brickinventoryapp.ui.screens.tapToFocus
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import androidx.camera.core.impl.Config as CameraConfig

/**
 * The camera setup both scanners share: the session of preview and image analysis carries
 * continuous autofocus (one repeating request feeds both), and a tap focuses once at that spot
 * without the camera cancelling it after a few seconds.
 *
 * Counter-check (run here): `.disableAutoCancel()` removed from tapToFocus → red
 * “a tap focuses once at the spot and keeps it” (auto cancel on).
 * Counter-check (run here): the `camera2Interop { … }` block removed from scannerSession → red
 * “the scanner session carries continuous autofocus” (session without AF mode).
 * Counter-check (run here): `CONTROL_AF_MODE_CONTINUOUS_PICTURE` → `CONTROL_AF_MODE_AUTO` → red, same test.
 * Counter-check (run here): `OUTPUT_IMAGE_FORMAT_YUV_420_888` → `RGBA_8888` → red “image analysis stays on YUV …”.
 * Counter-check (run here): the `ACTION_UP` condition removed → red “a tap focuses once …”
 * (down and up each focus).
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   tapper-without-stop  the shared tapToFocus lets the camera fall back after seconds
 *       → red “a tap focuses once at the spot and keeps it”
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class CameraSetupTest {

    private class RecordingControl : CameraControl {
        val actions = mutableListOf<FocusMeteringAction>()
        override fun startFocusAndMetering(action: FocusMeteringAction): ListenableFuture<FocusMeteringResult> {
            actions += action
            return Futures.immediateFuture(FocusMeteringResult.emptyInstance())
        }
        override fun enableTorch(torch: Boolean): ListenableFuture<Void?> = Futures.immediateVoidFuture()
        override fun cancelFocusAndMetering(): ListenableFuture<Void?> = Futures.immediateVoidFuture()
        override fun setZoomRatio(ratio: Float): ListenableFuture<Void?> = Futures.immediateVoidFuture()
        override fun setLinearZoom(linearZoom: Float): ListenableFuture<Void?> = Futures.immediateVoidFuture()
        override fun setExposureCompensationIndex(value: Int): ListenableFuture<Int> = Futures.immediateFuture(value)
    }

    private fun touch(action: Int) =
        MotionEvent.obtain(SystemClock.uptimeMillis(), SystemClock.uptimeMillis(), action, 50f, 50f, 0)

    @Test
    fun `a tap focuses once at the spot and keeps it`() {
        val preview = cameraPreview(ApplicationProvider.getApplicationContext())
        preview.layout(0, 0, 200, 200)
        val control = RecordingControl()
        tapToFocus(preview) { control }
        preview.dispatchTouchEvent(touch(MotionEvent.ACTION_DOWN))
        preview.dispatchTouchEvent(touch(MotionEvent.ACTION_UP))
        assertEquals("focus requests per tap", 1, control.actions.size)
        val action = control.actions.single()
        assertFalse("auto cancel on", action.isAutoCancelEnabled)
        assertEquals("AF points", 1, action.meteringPointsAf.size)
        assertEquals("AE points", 1, action.meteringPointsAe.size)
    }

    @Test
    fun `without a bound camera a tap does nothing`() {
        val preview = cameraPreview(ApplicationProvider.getApplicationContext())
        preview.layout(0, 0, 200, 200)
        tapToFocus(preview) { null }
        preview.dispatchTouchEvent(touch(MotionEvent.ACTION_UP))
    }

    /** The AF mode a session asks Camera2 for; CameraX names the option after the request key. */
    private fun afMode(config: CameraConfig): Any? {
        val option = config.listOptions().singleOrNull { it.id.endsWith(CaptureRequest.CONTROL_AF_MODE.name) } ?: return null
        return config.retrieveOption(option)
    }

    @Test
    fun `the scanner session carries continuous autofocus`() {
        val preview = Preview.Builder().build()
        val analysis = imageAnalyse(640, 480)
        val session = scannerSession(preview, analysis)
        assertEquals("AF mode", CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE, afMode(session.interopConfig))
        assertEquals("use cases", listOf(preview, analysis), session.useCases)
        assertEquals("a plain session has no AF mode", null, afMode(SessionConfig(listOf(preview, analysis)).interopConfig))
    }

    @Test
    fun `image analysis stays on YUV and keeps only the newest frame`() {
        val analysis = imageAnalyse(640, 480)
        assertEquals("format", ImageAnalysis.OUTPUT_IMAGE_FORMAT_YUV_420_888, analysis.outputImageFormat)
        assertEquals("backpressure", ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST, analysis.backpressureStrategy)
    }
}
