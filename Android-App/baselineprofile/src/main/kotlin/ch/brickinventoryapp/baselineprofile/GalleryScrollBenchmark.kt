package ch.brickinventoryapp.baselineprofile

import androidx.benchmark.macro.CompilationMode
import androidx.benchmark.macro.FrameTimingMetric
import androidx.benchmark.macro.StartupMode
import androidx.benchmark.macro.junit4.MacrobenchmarkRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.Until
import org.junit.Assume.assumeNotNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Frame times while flinging through the set gallery, signed in to the test server ([TestAccount]). Without a
 * server there is no gallery to scroll, so the test is skipped rather than measuring the setup screen.
 */
@RunWith(AndroidJUnit4::class)
class GalleryScrollBenchmark {

    @get:Rule
    val rule = MacrobenchmarkRule()

    @Test
    fun scrollGallery() {
        val account = TestAccount.fromArguments()
        assumeNotNull(account)
        rule.measureRepeated(
            packageName = PACKAGE,
            metrics = listOf(FrameTimingMetric()),
            compilationMode = CompilationMode.Partial(),
            iterations = ITERATIONS,
            startupMode = StartupMode.WARM,
            setupBlock = {
                pressHome()
                startActivityAndWait()
                signIn(checkNotNull(account))
                openTab(TABS)
                openTab("Sets")
            },
        ) {
            val list = checkNotNull(device.wait(Until.findObject(By.scrollable(true)), WAIT_MS)) { "no scrollable gallery" }
            // Off the system gesture area at the edges, or a fling turns into back or home.
            list.setGestureMargin(device.displayWidth / GESTURE_MARGIN_PART)
            repeat(FLINGS) {
                list.fling(Direction.DOWN)
                device.waitForIdle()
            }
            list.fling(Direction.UP)
        }
    }

    private companion object {
        const val ITERATIONS = 5
        const val FLINGS = 3
        const val GESTURE_MARGIN_PART = 5
    }
}
