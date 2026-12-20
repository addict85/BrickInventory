package ch.brickinventoryapp.baselineprofile

import androidx.benchmark.macro.CompilationMode
import androidx.benchmark.macro.FrameTimingMetric
import androidx.benchmark.macro.StartupMode
import androidx.benchmark.macro.StartupTimingMetric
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
 * The app with a large stock: the benchmark run seeds the test account with 20,000 manual parts on the server
 * (PROFILE_PARTS, scripts/ops/profile-account.js), never on the device, so the release build carries no fixture.
 * Measured: the cold start signed in with that stock in Room, and the frames while flinging the parts list.
 * The budgets stand in benchmark-thresholds.json; without a server the tests are skipped.
 */
@RunWith(AndroidJUnit4::class)
class LargeStockBenchmark {

    @get:Rule
    val rule = MacrobenchmarkRule()

    @Test
    fun startupWithLargeStock() {
        val account = TestAccount.fromArguments()
        assumeNotNull(account)
        rule.measureRepeated(
            packageName = PACKAGE,
            metrics = listOf(StartupTimingMetric()),
            compilationMode = CompilationMode.Partial(),
            iterations = ITERATIONS,
            startupMode = StartupMode.COLD,
            // Signed in and synced before the process is killed: the measured start reads the stored stock.
            setupBlock = {
                pressHome()
                startActivityAndWait()
                signIn(checkNotNull(account))
                openParts()
            },
        ) {
            startActivityAndWait()
        }
    }

    @Test
    fun scrollLargePartsList() {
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
                openParts()
            },
        ) {
            val list = checkNotNull(device.wait(Until.findObject(By.scrollable(true)), WAIT_MS)) { "no scrollable parts list" }
            list.setGestureMargin(device.displayWidth / GESTURE_MARGIN_PART)
            repeat(FLINGS) {
                list.fling(Direction.DOWN)
                device.waitForIdle()
            }
            list.fling(Direction.UP)
        }
    }

    // A seeded part on screen: the list has synced, not the empty state or a spinner being measured.
    private fun androidx.benchmark.macro.MacrobenchmarkScope.openParts() {
        openTab(TABS)
        openTab("Parts")
        check(device.wait(Until.hasObject(By.textStartsWith(SEEDED_PREFIX)), SYNC_MS)) { "the seeded parts did not arrive" }
    }

    private companion object {
        const val ITERATIONS = 5
        const val FLINGS = 6
        const val GESTURE_MARGIN_PART = 5

        /** The part numbers profile-account.js gives the seeded parts. */
        const val SEEDED_PREFIX = "bench"

        /** 20,000 rows over an emulator's network and into Room take longer than a screen change. */
        const val SYNC_MS = 120_000L
    }
}
