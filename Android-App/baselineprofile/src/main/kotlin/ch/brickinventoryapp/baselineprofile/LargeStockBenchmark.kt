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
 * Measured: the cold start signed in with that stock in Room (first frame and fully drawn), the frames while
 * flinging the parts list, and the frames while the order changes (20,000 parts sorted again off the main thread).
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
            // Time to full display needs the trace to reach reportFullyDrawn (ReportDrawnWhen in gallery and parts).
            frameAfterFullyDrawn()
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

    @Test
    fun changePartsOrder() {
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
            for (order in ORDERS) {
                checkNotNull(device.wait(Until.findObject(By.descStartsWith(SORT)), WAIT_MS)) { "no sort button" }.click()
                checkNotNull(device.wait(Until.findObject(By.text(order)), WAIT_MS)) { "no order „$order“" }.click()
                // The list stands in the new order once its sort button names it.
                check(device.wait(Until.hasObject(By.desc("$SORT $order")), WAIT_MS)) { "order „$order“ not applied" }
                device.waitForIdle()
            }
        }
    }

    // A seeded part on screen: the list has synced, not the empty state or a spinner being measured.
    private fun androidx.benchmark.macro.MacrobenchmarkScope.openParts() {
        openTab(TABS)
        openTab("Parts")
        check(device.wait(Until.hasObject(By.textStartsWith(SEEDED_PREFIX)), SYNC_MS)) {
            // The CI log shows only this message: what the screen showed instead tells the cause.
            val shown = device.findObjects(By.textContains("")).mapNotNull { it.text }.take(SHOWN_TEXTS)
            "the seeded parts did not arrive; on screen: $shown"
        }
    }

    private companion object {
        const val ITERATIONS = 5
        const val FLINGS = 6
        const val GESTURE_MARGIN_PART = 5

        /** The sort button's name (sort_menu_cd) and the three orders, ending where the list started. */
        const val SORT = "Sort:"
        val ORDERS = listOf("By name", "By count", "By colour")

        /** The part numbers profile-account.js gives the seeded parts. */
        const val SEEDED_PREFIX = "bench"
        const val SHOWN_TEXTS = 40

        /** 20,000 rows over an emulator's network and into Room take longer than a screen change. */
        const val SYNC_MS = 120_000L
    }
}
