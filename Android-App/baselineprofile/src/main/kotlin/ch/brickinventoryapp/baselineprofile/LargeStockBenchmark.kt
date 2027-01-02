package ch.brickinventoryapp.baselineprofile

import androidx.benchmark.macro.CompilationMode
import androidx.benchmark.macro.ExperimentalMetricApi
import androidx.benchmark.macro.FrameTimingMetric
import androidx.benchmark.macro.MemoryUsageMetric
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
import java.util.regex.Pattern

/**
 * The app with a large stock: the benchmark run seeds the test account with 20,000 manual parts on the server
 * (PROFILE_PARTS, scripts/ops/profile-account.js), never on the device, so the release build carries no fixture.
 * Measures cold start, the frames while flinging, searching, re-sorting and changing one part, and the list's memory;
 * the gate stands in benchmark-gate.json, and without a server the tests are skipped.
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

    /** A search typed piece by piece in 20,000 parts, then cleared: each piece is a query over the whole stock. */
    @Test
    fun searchLargePartsList() {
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
            for (typed in TYPED) {
                typeInto(typed)
                // A digit more than typed: a row, not the search field.
                val row = By.text(Pattern.compile("$typed\\d+.*"))
                check(device.wait(Until.hasObject(row), WAIT_MS)) { "no result for $typed; on screen: ${screenDump()}" }
            }
            typeInto("")
            device.waitForIdle()
        }
    }

    /**
     * One part's count raised in its detail and the list shown again: the store writes one row, and the list
     * decodes and places that row alone (IncrementalList) instead of reading and sorting all 20,000.
     */
    @Test
    fun changeOnePart() {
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
                openSeededPart()
            },
        ) {
            checkNotNull(device.wait(Until.findObject(By.desc(INCREASE)), WAIT_MS)) { "no count stepper" }.click()
            device.waitForIdle()
            device.pressBack()
            check(device.wait(Until.hasObject(By.scrollable(true)), WAIT_MS)) { "the parts list did not come back" }
            device.waitForIdle()
        }
    }

    /** Rendered memory with the whole list loaded: the cap in benchmark-gate.json limits it. */
    @OptIn(ExperimentalMetricApi::class)
    @Test
    fun partsListMemory() {
        val account = TestAccount.fromArguments()
        assumeNotNull(account)
        rule.measureRepeated(
            packageName = PACKAGE,
            metrics = listOf(MemoryUsageMetric(MemoryUsageMetric.Mode.Max)),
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
        }
    }

    // The seeded parts sort below the set parts: the search brings one onto the screen to open it.
    private fun androidx.benchmark.macro.MacrobenchmarkScope.openSeededPart() {
        val seeded = By.text(Pattern.compile("$SEEDED_PREFIX\\d+.*"))
        typeInto(SEEDED_PREFIX)
        checkNotNull(device.wait(Until.findObject(seeded), WAIT_MS)) { "no seeded part" }.click()
        check(device.wait(Until.hasObject(By.desc(INCREASE)), WAIT_MS)) { "the part's detail did not open" }
    }

    // A seeded part found by the search: the list has synced, not the empty state or a spinner being measured.
    // The seeded parts sort below the set parts, so only the search brings one onto the screen; it is cleared
    // again so that the measurements see the whole list.
    private fun androidx.benchmark.macro.MacrobenchmarkScope.openParts() {
        openTab(TABS)
        openTab("Parts")
        // A number after the prefix: the search field itself holds the bare prefix. The field is typed into
        // again per try: a sync that lands meanwhile can redraw the list and drop the first query.
        val seeded = By.text(Pattern.compile("$SEEDED_PREFIX\\d+.*"))
        val arrived = (1..SEARCH_TRIES).any {
            typeInto(SEEDED_PREFIX)
            device.wait(Until.hasObject(seeded), SYNC_MS / SEARCH_TRIES)
        }
        val shown = screenDump()
        typeInto("")
        device.waitForIdle()
        // The CI log shows only this message: what the screen showed instead tells the cause.
        check(arrived) { "the seeded parts did not arrive; on screen: $shown" }
    }

    private companion object {
        const val ITERATIONS = 5
        const val FLINGS = 6
        const val GESTURE_MARGIN_PART = 5

        /** The sort button's name (sort_menu_cd) and the three orders, ending where the list started. */
        const val SORT = "Sort:"
        val ORDERS = listOf("By name", "By count", "By colour")

        /** The count stepper's plus (cd_qty_increase). */
        const val INCREASE = "Increase count"

        /** The part numbers profile-account.js gives the seeded parts. */
        const val SEEDED_PREFIX = "bench"
        val TYPED = listOf("${SEEDED_PREFIX}1", "${SEEDED_PREFIX}19", "${SEEDED_PREFIX}199")
        const val SEARCH_TRIES = 3

        /** 20,000 rows over an emulator's network and into Room take longer than a screen change. */
        const val SYNC_MS = 120_000L
    }
}
