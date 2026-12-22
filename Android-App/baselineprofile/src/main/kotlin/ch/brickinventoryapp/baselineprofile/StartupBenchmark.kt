package ch.brickinventoryapp.baselineprofile

import androidx.benchmark.macro.CompilationMode
import androidx.benchmark.macro.StartupMode
import androidx.benchmark.macro.StartupTimingMetric
import androidx.benchmark.macro.junit4.MacrobenchmarkRule
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized

/**
 * Time to the first frame, cold (process gone) and warm (activity gone), on the release build with its Baseline
 * Profile as a user installs it (CompilationMode.Partial). The cold start without a stock is the reference of
 * the large-stock start (benchmark-gate.json, ratios); the CI script holds the medians against the last runs.
 */
@RunWith(Parameterized::class)
class StartupBenchmark(private val mode: StartupMode) {

    @get:Rule
    val rule = MacrobenchmarkRule()

    @Test
    fun startup() = rule.measureRepeated(
        packageName = PACKAGE,
        metrics = listOf(StartupTimingMetric()),
        compilationMode = CompilationMode.Partial(),
        iterations = ITERATIONS,
        startupMode = mode,
        setupBlock = { pressHome() },
    ) {
        startActivityAndWait()
        frameAfterFullyDrawn()
    }

    companion object {
        private const val ITERATIONS = 5

        @JvmStatic
        @Parameterized.Parameters(name = "{0}")
        fun modes(): List<StartupMode> = listOf(StartupMode.COLD, StartupMode.WARM)
    }
}
